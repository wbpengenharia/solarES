import { z } from 'zod';

export interface DateComponents {
  year: number;
  month: number; // 1-12
  day: number;   // 1-31
}

/**
 * Verifica se um ano é bissexto no calendário Gregoriano.
 */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

/**
 * Retorna o número de dias de um determinado mês e ano.
 */
export function getDaysInMonth(year: number, month: number): number {
  switch (month) {
    case 1: case 3: case 5: case 7: case 8: case 10: case 12:
      return 31;
    case 4: case 6: case 9: case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      return 0;
  }
}

/**
 * Decompõe e valida estritamente uma data de calendário sem distorções de fuso horário.
 * Suporta string 'YYYY-MM-DD', ISO string, ou objeto Date.
 */
export function parseDateComponents(input: string | Date | null | undefined): DateComponents | null {
  if (!input) return null;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;

    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);

    if (month < 1 || month > 12) return null;
    if (day < 1 || day > getDaysInMonth(year, month)) return null;

    return { year, month, day };
  }

  if (input instanceof Date && !isNaN(input.getTime())) {
    return {
      year: input.getFullYear(),
      month: input.getMonth() + 1,
      day: input.getDate(),
    };
  }

  return null;
}

/**
 * Verifica se a data fornecida é uma data válida no calendário gregoriano.
 */
export function isValidCalendarDate(input: string | Date | null | undefined): boolean {
  return parseDateComponents(input) !== null;
}

/**
 * Realiza o cálculo determinístico de idade em anos completos.
 * Compara estritamente componentes de calendário (ano, mês e dia) contra uma data de referência.
 * Imune a variações de fuso horário, horários de verão e aproximações de ponto flutuante.
 * 
 * Regra de ano bissexto: Quem nasce em 29/02 completa idade em 01/03 em anos não bissextos.
 */
export function calculateAge(
  dob: string | Date,
  referenceDate: string | Date = new Date()
): number {
  const birth = parseDateComponents(dob);
  const ref = parseDateComponents(referenceDate);

  if (!birth) {
    throw new Error('Data de nascimento inválida');
  }
  if (!ref) {
    throw new Error('Data de referência inválida');
  }

  let age = ref.year - birth.year;
  if (
    ref.month < birth.month ||
    (ref.month === birth.month && ref.day < birth.day)
  ) {
    age--;
  }

  return age;
}

/**
 * Indica se a idade determinística calculada classifica o usuário como menor de 18 anos.
 */
export function isMinor(
  dob: string | Date,
  referenceDate: string | Date = new Date()
): boolean {
  return calculateAge(dob, referenceDate) < 18;
}

/**
 * Mensagem jurídica oficial para exigência de autodeclaração conforme ECA Digital e LGPD Art. 14.
 */
export const ECA_LGPD_DECLARATION_TEXT = 
  'Declaro, sob as penas da lei, que sou menor de 18 anos e possuo autodeclaração / autorização expressa dos pais ou responsáveis legais para cadastro e tratamento de dados pessoais, em conformidade com o ECA Digital e o Art. 14 da LGPD.';

export const ECA_LGPD_BLOCK_ERROR = 
  'Conforme o ECA Digital e o Art. 14 da LGPD, o cadastro de menores de 18 anos exige autodeclaração e consentimento prévio dos pais ou responsáveis legais.';

/**
 * Cria um schema Zod configurado com uma data de referência (padrão: hoje).
 * Permite testes determinísticos e validações consistentes no frontend e backend.
 */
export function createCadastroSchema(referenceDate: string | Date = new Date()) {
  return z
    .object({
      nome: z
        .string({ required_error: 'Nome completo é obrigatório' })
        .trim()
        .min(2, 'Nome deve ter pelo menos 2 caracteres'),
      email: z
        .string({ required_error: 'Email é obrigatório' })
        .trim()
        .email('Email inválido'),
      password: z
        .string({ required_error: 'Senha é obrigatória' })
        .min(6, 'A senha deve ter pelo menos 6 caracteres'),
      dataNascimento: z
        .string({ required_error: 'Data de nascimento é obrigatória' })
        .trim()
        .min(1, 'Data de nascimento é obrigatória')
        .refine((val) => /^\d{4}-\d{2}-\d{2}$/.test(val), {
          message: 'Data de nascimento deve seguir o formato AAAA-MM-DD',
        })
        .refine((val) => isValidCalendarDate(val), {
          message: 'Data de nascimento inexistente ou inválida no calendário',
        })
        .refine(
          (val) => {
            try {
              return calculateAge(val, referenceDate) >= 0;
            } catch {
              return false;
            }
          },
          {
            message: 'Data de nascimento não pode estar no futuro',
          }
        )
        .refine(
          (val) => {
            try {
              return calculateAge(val, referenceDate) <= 120;
            } catch {
              return false;
            }
          },
          {
            message: 'Data de nascimento excede o limite aceitável (máximo 120 anos)',
          }
        ),
      autodeclaracaoMenor: z.boolean().default(false),
    })
    .superRefine((data, ctx) => {
      if (!isValidCalendarDate(data.dataNascimento)) return;

      try {
        const age = calculateAge(data.dataNascimento, referenceDate);
        if (age >= 0 && age < 18 && !data.autodeclaracaoMenor) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['autodeclaracaoMenor'],
            message: ECA_LGPD_BLOCK_ERROR,
          });
        }
      } catch {
        // Ignora caso cálculo falhe devido a erro prévio de data
      }
    });
}

/**
 * Instância padrão do schema para runtime geral.
 */
export const cadastroSchema = createCadastroSchema();

export type CadastroFormData = z.infer<typeof cadastroSchema>;

export interface ValidationResult<T = CadastroFormData> {
  success: boolean;
  data?: T;
  errors?: Record<string, string>;
  errorMessage?: string;
  age?: number;
  isMinor?: boolean;
}

/**
 * Validador unificado para uso no front e no back-end.
 */
export function validateCadastroPayload(
  payload: unknown,
  referenceDate: string | Date = new Date()
): ValidationResult<CadastroFormData> {
  const schema = createCadastroSchema(referenceDate);
  const result = schema.safeParse(payload);

  if (!result.success) {
    const errors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] ? String(issue.path[0]) : '_global';
      if (!errors[field]) {
        errors[field] = issue.message;
      }
    }
    const firstErrorMessage = result.error.issues[0]?.message || 'Dados inválidos';
    return {
      success: false,
      errors,
      errorMessage: firstErrorMessage,
    };
  }

  const age = calculateAge(result.data.dataNascimento, referenceDate);
  return {
    success: true,
    data: result.data,
    age,
    isMinor: age < 18,
  };
}
