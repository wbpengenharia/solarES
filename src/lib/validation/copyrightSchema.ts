import { z } from 'zod';

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Proíbe caracteres de controle ASCII exceto quebras de linha normais
const controlCharsRegex = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

export const copyrightNoticeSchema = z.object({
  content_url: z
    .string()
    .trim()
    .min(1, 'A URL do conteúdo é obrigatória')
    .max(4096, 'A URL deve ter no máximo 4096 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'A URL contém caracteres inválidos')
    .refine((val) => {
      try {
        const u = new URL(val);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    }, 'Forneça uma URL válida iniciada por http:// ou https://'),

  rights_holder: z
    .string()
    .trim()
    .min(2, 'O titular dos direitos deve ter entre 2 e 200 caracteres')
    .max(200, 'O titular dos direitos deve ter entre 2 e 200 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'O texto contém caracteres inválidos'),

  claimant_capacity: z.enum(['owner', 'authorized_agent'], {
    errorMap: () => ({ message: 'Declare sua capacidade para representar o titular dos direitos' }),
  }),

  claimant_name: z
    .string()
    .trim()
    .min(2, 'O nome do declarante deve ter entre 2 e 200 caracteres')
    .max(200, 'O nome do declarante deve ter entre 2 e 200 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'O nome contém caracteres inválidos'),

  claimant_email: z
    .string()
    .trim()
    .min(3, 'O e-mail de contato é obrigatório')
    .max(254, 'O e-mail deve ter no máximo 254 caracteres')
    .refine((val) => emailRegex.test(val), 'Informe um e-mail de contato válido'),

  work_description: z
    .string()
    .trim()
    .min(10, 'A descrição da obra protegida deve ter pelo menos 10 caracteres')
    .max(4000, 'A descrição da obra protegida deve ter no máximo 4000 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'A descrição contém caracteres inválidos'),

  infringement_description: z
    .string()
    .trim()
    .min(10, 'A descrição da infração deve ter pelo menos 10 caracteres')
    .max(4000, 'A descrição da infração deve ter no máximo 4000 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'A descrição da infração contém caracteres inválidos'),

  ownership_evidence: z
    .string()
    .trim()
    .min(10, 'As provas de titularidade devem ter pelo menos 10 caracteres')
    .max(8000, 'As provas de titularidade devem ter no máximo 8000 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'O texto de provas contém caracteres inválidos'),

  signature: z
    .string()
    .trim()
    .min(2, 'A assinatura eletrônica deve ter entre 2 e 200 caracteres')
    .max(200, 'A assinatura eletrônica deve ter entre 2 e 200 caracteres')
    .refine((val) => !controlCharsRegex.test(val), 'A assinatura contém caracteres inválidos'),

  good_faith: z.literal(true, {
    errorMap: () => ({ message: 'Você deve aceitar a declaração formal de boa-fé' }),
  }),

  accuracy_declaration: z.literal(true, {
    errorMap: () => ({ message: 'Você deve aceitar a declaração de veracidade sob as penas da lei' }),
  }),

  captcha_token: z.string().max(2048, 'Token CAPTCHA inválido').optional(),
});

export type CopyrightNoticeFormData = z.infer<typeof copyrightNoticeSchema>;

export interface CopyrightValidationResult {
  success: boolean;
  data?: CopyrightNoticeFormData;
  errors?: Record<string, string>;
  errorMessage?: string;
}

export function validateCopyrightNotice(payload: unknown): CopyrightValidationResult {
  const result = copyrightNoticeSchema.safeParse(payload);
  if (!result.success) {
    const errors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const field = issue.path[0] ? String(issue.path[0]) : '_global';
      if (!errors[field]) {
        errors[field] = issue.message;
      }
    }
    return {
      success: false,
      errors,
      errorMessage: result.error.issues[0]?.message || 'Preencha todos os campos obrigatórios corretamente',
    };
  }

  return {
    success: true,
    data: result.data,
  };
}
