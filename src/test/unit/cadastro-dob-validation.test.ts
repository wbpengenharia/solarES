import { describe, it, expect } from 'vitest';
import {
  calculateAge,
  isMinor,
  isLeapYear,
  getDaysInMonth,
  parseDateComponents,
  isValidCalendarDate,
  createCadastroSchema,
  validateCadastroPayload,
  ECA_LGPD_BLOCK_ERROR,
} from '@/lib/validation/cadastroSchema';

describe('Cálculo Determinístico de Idade e Calendário (DOB)', () => {
  const refDate = '2026-10-12';

  it('deve identificar anos bissextos corretamente', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2008)).toBe(true);
    expect(isLeapYear(2000)).toBe(true); // divisível por 400
    expect(isLeapYear(1900)).toBe(false); // divisível por 100 mas não 400
    expect(isLeapYear(2023)).toBe(false);
    expect(isLeapYear(2025)).toBe(false);
    expect(isLeapYear(2026)).toBe(false);
  });

  it('deve calcular dias do mês corretamente considerando ano bissexto', () => {
    expect(getDaysInMonth(2024, 2)).toBe(29);
    expect(getDaysInMonth(2026, 2)).toBe(28);
    expect(getDaysInMonth(2026, 4)).toBe(30);
    expect(getDaysInMonth(2026, 10)).toBe(31);
    expect(getDaysInMonth(2026, 13)).toBe(0);
  });

  it('deve validar datas de calendário e rejeitar datas inexistentes', () => {
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2025-02-29')).toBe(false); // 2025 não é bissexto
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false); // abril tem 30 dias
    expect(isValidCalendarDate('2026-12-31')).toBe(true);
    expect(isValidCalendarDate('data-invalida')).toBe(false);
  });

  it('deve calcular exatamente 18 anos no dia do aniversário (Data Limite Exata)', () => {
    // Nascido em 2008-10-12, avaliado em 2026-10-12 -> 18 anos cravados
    const age = calculateAge('2008-10-12', refDate);
    expect(age).toBe(18);
    expect(isMinor('2008-10-12', refDate)).toBe(false);
  });

  it('deve calcular 17 anos na véspera do aniversário de 18 anos (Data Limite Menor: 1 dia antes)', () => {
    // Nascido em 2008-10-13, avaliado em 2026-10-12 -> faltam 24h para 18 anos
    const age = calculateAge('2008-10-13', refDate);
    expect(age).toBe(17);
    expect(isMinor('2008-10-13', refDate)).toBe(true);
  });

  it('deve calcular 18 anos no dia seguinte ao aniversário de 18 anos (1 dia depois)', () => {
    // Nascido em 2008-10-11, avaliado em 2026-10-12 -> 18 anos completos e 1 dia
    const age = calculateAge('2008-10-11', refDate);
    expect(age).toBe(18);
    expect(isMinor('2008-10-11', refDate)).toBe(false);
  });

  it('deve lidar deterministicamente com nascidos em ano bissexto (29 de Fevereiro)', () => {
    // Nascido em 29/02/2008:
    // Em 2026 (ano não bissexto):
    // Em 28/02/2026: ainda não completou 18 anos (idade = 17)
    expect(calculateAge('2008-02-29', '2026-02-28')).toBe(17);
    expect(isMinor('2008-02-29', '2026-02-28')).toBe(true);

    // Em 01/03/2026: completou 18 anos
    expect(calculateAge('2008-02-29', '2026-03-01')).toBe(18);
    expect(isMinor('2008-02-29', '2026-03-01')).toBe(false);

    // Em 2024 (ano bissexto):
    // Em 28/02/2024: 15 anos
    expect(calculateAge('2008-02-29', '2024-02-28')).toBe(15);
    // Em 29/02/2024: 16 anos exatos
    expect(calculateAge('2008-02-29', '2024-02-29')).toBe(16);
  });

  it('deve retornar idade negativa quando data de nascimento estiver no futuro', () => {
    const ageTomorrow = calculateAge('2026-10-13', refDate);
    expect(ageTomorrow).toBe(-1);

    const ageNextYear = calculateAge('2027-10-12', refDate);
    expect(ageNextYear).toBe(-1);
  });

  it('deve aceitar instâncias de Date mantendo resultado idêntico a strings YYYY-MM-DD', () => {
    const birthDateObj = new Date(2008, 9, 12); // Outubro = mês índice 9
    const refDateObj = new Date(2026, 9, 12);
    expect(calculateAge(birthDateObj, refDateObj)).toBe(18);
  });
});

describe('Schema Zod de Validação de Cadastro & Conformidade ECA / LGPD Art. 14', () => {
  const refDate = '2026-10-12';
  const schema = createCadastroSchema(refDate);

  const baseAdult = {
    nome: 'Carlos da Silva',
    email: 'carlos@exemplo.com',
    password: 'senhaSegura123',
    dataNascimento: '2008-10-12', // 18 anos exatos
    autodeclaracaoMenor: false,
  };

  it('deve aprovar cadastro de maior de 18 anos sem necessidade de autodeclaração', () => {
    const res = schema.safeParse(baseAdult);
    expect(res.success).toBe(true);
  });

  it('deve BLOQUEAR menor de 18 anos (17 anos e 364 dias) sem autodeclaração (ECA / LGPD Art. 14)', () => {
    const payloadMenorSemConsentimento = {
      ...baseAdult,
      nome: 'Jovem Aprendiz',
      dataNascimento: '2008-10-13', // 17 anos (1 dia antes dos 18)
      autodeclaracaoMenor: false,
    };

    const res = schema.safeParse(payloadMenorSemConsentimento);
    expect(res.success).toBe(false);
    if (!res.success) {
      const issue = res.error.issues.find((i) => i.path.includes('autodeclaracaoMenor'));
      expect(issue).toBeDefined();
      expect(issue?.message).toBe(ECA_LGPD_BLOCK_ERROR);
    }
  });

  it('deve APROVAR menor de 18 anos com autodeclaração genérica válida (ECA / LGPD Art. 14)', () => {
    const payloadMenorComConsentimento = {
      ...baseAdult,
      nome: 'Jovem Aprendiz',
      dataNascimento: '2008-10-13', // 17 anos
      autodeclaracaoMenor: true,
    };

    const res = schema.safeParse(payloadMenorComConsentimento);
    expect(res.success).toBe(true);
  });

  it('deve rejeitar data de nascimento no futuro', () => {
    const payloadFuturo = {
      ...baseAdult,
      dataNascimento: '2026-10-13',
    };
    const res = schema.safeParse(payloadFuturo);
    expect(res.success).toBe(false);
    if (!res.success) {
      const issue = res.error.issues.find((i) => i.path.includes('dataNascimento'));
      expect(issue?.message).toContain('Data de nascimento não pode estar no futuro');
    }
  });

  it('deve rejeitar data de nascimento que ultrapasse limite biológico plausível (> 120 anos)', () => {
    const payloadCentenario = {
      ...baseAdult,
      dataNascimento: '1890-01-01',
    };
    const res = schema.safeParse(payloadCentenario);
    expect(res.success).toBe(false);
    if (!res.success) {
      const issue = res.error.issues.find((i) => i.path.includes('dataNascimento'));
      expect(issue?.message).toContain('excede o limite aceitável');
    }
  });

  it('deve rejeitar data com dia inexistente no calendário (ex: 29 de fevereiro em ano comum)', () => {
    const payloadInvalido = {
      ...baseAdult,
      dataNascimento: '2025-02-29',
    };
    const res = schema.safeParse(payloadInvalido);
    expect(res.success).toBe(false);
    if (!res.success) {
      const issue = res.error.issues.find((i) => i.path.includes('dataNascimento'));
      expect(issue?.message).toContain('inexistente ou inválida');
    }
  });

  it('deve rejeitar senha com menos de 6 caracteres e email malformatado', () => {
    const payloadSenhaCurta = {
      ...baseAdult,
      email: 'invalido',
      password: '123',
    };
    const res = schema.safeParse(payloadSenhaCurta);
    expect(res.success).toBe(false);
    if (!res.success) {
      const issues = res.error.issues.map((i) => i.path[0]);
      expect(issues).toContain('email');
      expect(issues).toContain('password');
    }
  });
});

describe('Helper Unificado de Validação de Payload (validateCadastroPayload)', () => {
  const refDate = '2026-10-12';

  it('deve retornar objeto estruturado com idade calculada para maior de idade', () => {
    const result = validateCadastroPayload(
      {
        nome: 'Maria Silva',
        email: 'maria@empresa.com',
        password: 'minhasenhaforte',
        dataNascimento: '1995-05-20',
        autodeclaracaoMenor: false,
      },
      refDate
    );

    expect(result.success).toBe(true);
    expect(result.isMinor).toBe(false);
    expect(result.age).toBe(31);
    expect(result.data?.nome).toBe('Maria Silva');
  });

  it('deve bloquear menor de idade sem autodeclaração e retornar mensagem legal', () => {
    const result = validateCadastroPayload(
      {
        nome: 'Lucas Santos',
        email: 'lucas@empresa.com',
        password: 'minhasenhaforte',
        dataNascimento: '2010-06-15', // 16 anos
        autodeclaracaoMenor: false,
      },
      refDate
    );

    expect(result.success).toBe(false);
    expect(result.errors?.autodeclaracaoMenor).toBe(ECA_LGPD_BLOCK_ERROR);
    expect(result.errorMessage).toBe(ECA_LGPD_BLOCK_ERROR);
  });

  it('deve aprovar menor de idade quando a autodeclaração genérica estiver preenchida', () => {
    const result = validateCadastroPayload(
      {
        nome: 'Lucas Santos',
        email: 'lucas@empresa.com',
        password: 'minhasenhaforte',
        dataNascimento: '2010-06-15',
        autodeclaracaoMenor: true,
      },
      refDate
    );

    expect(result.success).toBe(true);
    expect(result.isMinor).toBe(true);
    expect(result.age).toBe(16);
  });
});

describe('Testes de Limites Estritos de Calendário & Fronteiras Extremas', () => {
  const refDate = '2026-10-12';
  const schema = createCadastroSchema(refDate);

  const baseUser = {
    nome: 'Teste Fronteira',
    email: 'fronteira@exemplo.com',
    password: 'senhaSegura123',
    autodeclaracaoMenor: false,
  };

  it('deve rejeitar dia 31 em todos os meses que possuem apenas 30 dias (Abril, Junho, Setembro, Novembro)', () => {
    const mesesCom30Dias = ['04', '06', '09', '11'];
    for (const mes of mesesCom30Dias) {
      const dataInvalida = `2026-${mes}-31`;
      expect(isValidCalendarDate(dataInvalida)).toBe(false);
      const res = schema.safeParse({ ...baseUser, dataNascimento: dataInvalida });
      expect(res.success).toBe(false);
    }
  });

  it('deve aceitar dia 31 nos meses que possuem 31 dias (Jan, Mar, Mai, Jul, Ago, Out, Dez)', () => {
    const mesesCom31Dias = ['01', '03', '05', '07', '08', '10', '12'];
    for (const mes of mesesCom31Dias) {
      const dataValida = `2000-${mes}-31`;
      expect(isValidCalendarDate(dataValida)).toBe(true);
      const res = schema.safeParse({ ...baseUser, dataNascimento: dataValida });
      expect(res.success).toBe(true);
    }
  });

  it('deve rejeitar meses fora do intervalo 01-12 e dias fora do intervalo 01-31', () => {
    expect(isValidCalendarDate('2026-00-15')).toBe(false);
    expect(isValidCalendarDate('2026-13-15')).toBe(false);
    expect(isValidCalendarDate('2026-05-00')).toBe(false);
    expect(isValidCalendarDate('2026-05-32')).toBe(false);
  });

  it('deve aprovar exatamente no limite máximo de 120 anos', () => {
    // Nascido em 1906-10-12, avaliado em 2026-10-12 -> exatamente 120 anos
    const res = schema.safeParse({
      ...baseUser,
      dataNascimento: '1906-10-12',
    });
    expect(res.success).toBe(true);
  });

  it('deve rejeitar quem tem 121 anos (1 ano além do limite máximo aceitável)', () => {
    // Nascido em 1905-10-12, avaliado em 2026-10-12 -> 121 anos
    const res = schema.safeParse({
      ...baseUser,
      dataNascimento: '1905-10-12',
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      const issue = res.error.issues.find((i) => i.path.includes('dataNascimento'));
      expect(issue?.message).toContain('excede o limite aceitável');
    }
  });

  it('deve classificar recém-nascido (nascido hoje, idade 0) como menor e bloquear sem autodeclaração', () => {
    // Nascido hoje: 2026-10-12 -> idade 0
    expect(calculateAge('2026-10-12', refDate)).toBe(0);
    expect(isMinor('2026-10-12', refDate)).toBe(true);

    const semConsentimento = schema.safeParse({
      ...baseUser,
      dataNascimento: '2026-10-12',
      autodeclaracaoMenor: false,
    });
    expect(semConsentimento.success).toBe(false);

    const comConsentimento = schema.safeParse({
      ...baseUser,
      dataNascimento: '2026-10-12',
      autodeclaracaoMenor: true,
    });
    expect(comConsentimento.success).toBe(true);
  });
});

describe('Simulação Determinística do Back-end (Edge Function & API)', () => {
  const refDate = '2026-10-12';

  // Simulação pura do validador implementado na Edge Function manage-users
  function backendValidateUserCreation(body: {
    email?: string;
    password?: string;
    nome?: string;
    data_nascimento?: string;
    autodeclaracao_menor?: boolean;
  }, referenceDate = refDate) {
    const rawDob = body.data_nascimento;
    const autodeclaracaoMenor = Boolean(body.autodeclaracao_menor);

    if (!body.email || !body.password) {
      return { status: 400, error: 'Email e senha são obrigatórios' };
    }
    if (typeof body.password === 'string' && body.password.length < 6) {
      return { status: 400, error: 'A senha deve ter pelo menos 6 caracteres' };
    }
    if (!rawDob || typeof rawDob !== 'string') {
      return { status: 400, error: 'Data de nascimento (DOB) é obrigatória (formato AAAA-MM-DD)' };
    }
    if (!isValidCalendarDate(rawDob)) {
      return { status: 400, error: 'Data de nascimento inválida ou inexistente no calendário' };
    }

    const calculatedAge = calculateAge(rawDob, referenceDate);
    if (calculatedAge < 0) {
      return { status: 400, error: 'Data de nascimento não pode estar no futuro' };
    }
    if (calculatedAge > 120) {
      return { status: 400, error: 'Data de nascimento excede o limite aceitável (máximo 120 anos)' };
    }
    if (calculatedAge < 18 && !autodeclaracaoMenor) {
      return {
        status: 400,
        error: 'Cadastro bloqueado: Menores de 18 anos exigem autodeclaração e consentimento dos pais ou responsáveis legais conforme o ECA Digital e Art. 14 da LGPD.',
        is_minor: true,
        idade: calculatedAge,
      };
    }

    return {
      status: 200,
      success: true,
      idade: calculatedAge,
      is_minor: calculatedAge < 18,
    };
  }

  it('deve rejeitar requisição sem DOB no back-end com status 400', () => {
    const res = backendValidateUserCreation({
      email: 'teste@crm.com',
      password: 'senhaForte123',
    });
    expect(res.status).toBe(400);
    expect(res.error).toContain('Data de nascimento (DOB) é obrigatória');
  });

  it('deve rejeitar data no futuro no back-end com status 400', () => {
    const res = backendValidateUserCreation({
      email: 'teste@crm.com',
      password: 'senhaForte123',
      data_nascimento: '2026-10-13',
    });
    expect(res.status).toBe(400);
    expect(res.error).toContain('não pode estar no futuro');
  });

  it('deve bloquear menor de 18 anos sem autodeclaração no back-end com menção explícita ao ECA e LGPD', () => {
    const res = backendValidateUserCreation({
      email: 'jovem@crm.com',
      password: 'senhaForte123',
      data_nascimento: '2009-01-01', // 17 anos
      autodeclaracao_menor: false,
    });
    expect(res.status).toBe(400);
    expect(res.error).toContain('ECA Digital');
    expect(res.error).toContain('Art. 14 da LGPD');
    expect(res.is_minor).toBe(true);
    expect(res.idade).toBe(17);
  });

  it('deve aprovar menor de 18 anos com autodeclaração no back-end', () => {
    const res = backendValidateUserCreation({
      email: 'jovem@crm.com',
      password: 'senhaForte123',
      data_nascimento: '2009-01-01',
      autodeclaracao_menor: true,
    });
    expect(res.status).toBe(200);
    expect(res.success).toBe(true);
    expect(res.is_minor).toBe(true);
    expect(res.idade).toBe(17);
  });

  it('deve aprovar maior de 18 anos no back-end sem requerer autodeclaração', () => {
    const res = backendValidateUserCreation({
      email: 'adulto@crm.com',
      password: 'senhaForte123',
      data_nascimento: '2000-01-01', // 26 anos
      autodeclaracao_menor: false,
    });
    expect(res.status).toBe(200);
    expect(res.success).toBe(true);
    expect(res.is_minor).toBe(false);
    expect(res.idade).toBe(26);
  });
});

