import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CopyrightReportPage from '@/pages/CopyrightReportPage';
import {
  validateCopyrightNotice,
  copyrightNoticeSchema,
} from '@/lib/validation/copyrightSchema';
import { supabase } from '@/integrations/supabase/client';

describe('Validação do Schema de Notificação de Direitos Autorais (copyrightSchema)', () => {
  const validPayload = {
    content_url: 'https://xyz.supabase.co/storage/v1/object/public/documentos-clientes/obra.pdf',
    rights_holder: 'Empresa Criativa Ltda',
    claimant_capacity: 'owner',
    claimant_name: 'Maria Silva',
    claimant_email: 'maria@empresa.com',
    work_description: 'Documento técnico e planta baixa com layout autoral exclusivo.',
    infringement_description: 'O arquivo foi copiado e publicado integralmente sem autorização prévia.',
    ownership_evidence: 'Registro no INPI nº 123456 e contrato social comprovando autoria.',
    signature: 'Maria Silva',
    good_faith: true,
    accuracy_declaration: true,
  };

  it('deve aceitar payload válido com todos os requisitos atendidos', () => {
    const result = validateCopyrightNotice(validPayload);
    expect(result.success).toBe(true);
    expect(result.data?.rights_holder).toBe('Empresa Criativa Ltda');
    expect(result.data?.claimant_capacity).toBe('owner');
  });

  it('deve rejeitar URL inválida ou não-HTTP(S)', () => {
    const result = validateCopyrightNotice({ ...validPayload, content_url: 'ftp://invalido' });
    expect(result.success).toBe(false);
    expect(result.errors?.content_url).toBeDefined();

    const emptyResult = validateCopyrightNotice({ ...validPayload, content_url: '' });
    expect(emptyResult.success).toBe(false);
    expect(emptyResult.errors?.content_url).toBeDefined();
  });

  it('deve rejeitar e-mail inválido', () => {
    const result = validateCopyrightNotice({ ...validPayload, claimant_email: 'invalido-sem-arroba' });
    expect(result.success).toBe(false);
    expect(result.errors?.claimant_email).toBeDefined();
  });

  it('deve validar limites mínimos de caracteres para descrições e titularidade', () => {
    const shortWork = validateCopyrightNotice({ ...validPayload, work_description: 'curto' });
    expect(shortWork.success).toBe(false);
    expect(shortWork.errors?.work_description).toContain('pelo menos 10 caracteres');

    const shortInfringement = validateCopyrightNotice({ ...validPayload, infringement_description: 'curto' });
    expect(shortInfringement.success).toBe(false);
    expect(shortInfringement.errors?.infringement_description).toContain('pelo menos 10 caracteres');

    const shortEvidence = validateCopyrightNotice({ ...validPayload, ownership_evidence: 'curto' });
    expect(shortEvidence.success).toBe(false);
    expect(shortEvidence.errors?.ownership_evidence).toContain('pelo menos 10 caracteres');

    const shortHolder = validateCopyrightNotice({ ...validPayload, rights_holder: 'A' });
    expect(shortHolder.success).toBe(false);
    expect(shortHolder.errors?.rights_holder).toBeDefined();
  });

  it('deve exigir aceitação obrigatória de boa-fé e declaração de veracidade', () => {
    const noGoodFaith = validateCopyrightNotice({ ...validPayload, good_faith: false });
    expect(noGoodFaith.success).toBe(false);
    expect(noGoodFaith.errors?.good_faith).toBeDefined();

    const noAccuracy = validateCopyrightNotice({ ...validPayload, accuracy_declaration: false });
    expect(noAccuracy.success).toBe(false);
    expect(noAccuracy.errors?.accuracy_declaration).toBeDefined();
  });

  it('deve aceitar representante legal autorizado como capacidade', () => {
    const agentPayload = { ...validPayload, claimant_capacity: 'authorized_agent' };
    const result = validateCopyrightNotice(agentPayload);
    expect(result.success).toBe(true);
    expect(result.data?.claimant_capacity).toBe('authorized_agent');
  });
});

describe('Página CopyrightReportPage (Componente e Fluxo)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('deve renderizar os campos do formulário e cabeçalho corretamente', () => {
    render(
      <MemoryRouter>
        <CopyrightReportPage />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /Notificação de Violação de Direitos Autorais/i })).toBeInTheDocument();
    expect(screen.getByLabelFor ? screen.getByLabelFor('content_url') : screen.getByText(/URL do Conteúdo Hospedado/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Titular dos Direitos Autorais/i)[0]).toBeInTheDocument();
    expect(screen.getByText(/Descrição da Obra Original Protegida/i)).toBeInTheDocument();
    expect(screen.getByText(/Descrição da Infração/i)).toBeInTheDocument();
    expect(screen.getByText(/Provas de Titularidade dos Direitos/i)).toBeInTheDocument();
    expect(screen.getByText(/Nome Completo do Declarante/i)).toBeInTheDocument();
    expect(screen.getByText(/E-mail Oficial para Notificações/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Assinatura Eletrônica/i)[0]).toBeInTheDocument();
    expect(screen.getByText(/boa-fé/i)).toBeInTheDocument();
    expect(screen.getByText(/penas da lei/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar Denúncia Formal/i })).toBeInTheDocument();
  });

  it('deve exibir erros de validação ao tentar submeter formulário vazio', async () => {
    render(
      <MemoryRouter>
        <CopyrightReportPage />
      </MemoryRouter>
    );

    const submitBtn = screen.getByRole('button', { name: /Enviar Denúncia Formal/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText(/A URL do conteúdo é obrigatória/i)).toBeInTheDocument();
      expect(screen.getByText(/O titular dos direitos deve ter entre 2 e 200 caracteres/i)).toBeInTheDocument();
    });
  });

  it('deve submeter com sucesso para a edge function supabase e renderizar a tela de confirmação', async () => {
    const invokeSpy = vi.spyOn(Object.getPrototypeOf(supabase.functions), 'invoke').mockResolvedValueOnce({
      data: {
        notice_id: 'notice-abc-12345',
        status: 'quarantined',
        provisional: true,
      },
      error: null,
    } as any);

    render(
      <MemoryRouter>
        <CopyrightReportPage />
      </MemoryRouter>
    );

    // Preenche campos
    fireEvent.change(screen.getByPlaceholderText(/supabase\.co\/storage/i), {
      target: { value: 'https://test.supabase.co/storage/v1/object/public/documentos-clientes/doc.pdf' },
    });
    fireEvent.change(screen.getByPlaceholderText(/razão social da empresa/i), {
      target: { value: 'Solar Engenharia' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Descreva detalhadamente a obra autoral/i), {
      target: { value: 'Projeto executivo unifilar de 100kWp com diagramas proprietários.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Explique como o material hospedado infringe/i), {
      target: { value: 'Uso comercial indevido sem licença ou cessão de direitos autorais.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Insira URLs de publicação original/i), {
      target: { value: 'Registro CREA ART nº 987654321 e publicação oficial prévia em 2025.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/^Seu nome completo$/i), {
      target: { value: 'Carlos Engenheiro' },
    });
    fireEvent.change(screen.getByPlaceholderText(/seu\.email@empresa\.com/i), {
      target: { value: 'carlos@empresa.com' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Digite seu nome completo como assinatura/i), {
      target: { value: 'Carlos Engenheiro' },
    });

    // Checkboxes via labels
    fireEvent.click(screen.getByLabelText(/boa-fé/i));
    fireEvent.click(screen.getByLabelText(/penas da lei/i));

    const submitBtn = screen.getByRole('button', { name: /Enviar Denúncia Formal/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledTimes(1);
    });

    const invokeCall = invokeSpy.mock.calls[0];
    expect(invokeCall[0]).toBe('copyright-report');
    expect(invokeCall[1]?.body).toMatchObject({
      content_url: 'https://test.supabase.co/storage/v1/object/public/documentos-clientes/doc.pdf',
      rights_holder: 'Solar Engenharia',
      claimant_capacity: 'owner',
      claimant_name: 'Carlos Engenheiro',
      claimant_email: 'carlos@empresa.com',
      work_description: 'Projeto executivo unifilar de 100kWp com diagramas proprietários.',
      signature: 'Carlos Engenheiro',
      good_faith: true,
      accuracy_declaration: true,
    });
    expect(invokeCall[1]?.headers).toHaveProperty('Idempotency-Key');

    // Confirmação de Sucesso
    await waitFor(() => {
      expect(screen.getByText(/Denúncia de Violação Recebida/i)).toBeInTheDocument();
      expect(screen.getByText(/notice-abc-12345/i)).toBeInTheDocument();
    });
  });

  it('deve exibir mensagem de erro visual quando a edge function retornar erro', async () => {
    vi.spyOn(Object.getPrototypeOf(supabase.functions), 'invoke').mockResolvedValueOnce({
      data: null,
      error: {
        message: 'Identify an exact content URL hosted by this platform',
      },
    } as any);

    render(
      <MemoryRouter>
        <CopyrightReportPage />
      </MemoryRouter>
    );

    // Preenche com dados válidos no front
    fireEvent.change(screen.getByPlaceholderText(/supabase\.co\/storage/i), {
      target: { value: 'https://externo.com/imagem.png' },
    });
    fireEvent.change(screen.getByPlaceholderText(/razão social da empresa/i), {
      target: { value: 'Solar Engenharia' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Descreva detalhadamente a obra autoral/i), {
      target: { value: 'Projeto executivo unifilar de 100kWp com diagramas proprietários.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Explique como o material hospedado infringe/i), {
      target: { value: 'Uso comercial indevido sem licença ou cessão de direitos autorais.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Insira URLs de publicação original/i), {
      target: { value: 'Registro CREA ART nº 987654321 e publicação oficial prévia em 2025.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/^Seu nome completo$/i), {
      target: { value: 'Carlos Engenheiro' },
    });
    fireEvent.change(screen.getByPlaceholderText(/seu\.email@empresa\.com/i), {
      target: { value: 'carlos@empresa.com' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Digite seu nome completo como assinatura/i), {
      target: { value: 'Carlos Engenheiro' },
    });

    fireEvent.click(screen.getByLabelText(/boa-fé/i));
    fireEvent.click(screen.getByLabelText(/penas da lei/i));

    const submitBtn = screen.getByRole('button', { name: /Enviar Denúncia Formal/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText(/Erro ao enviar notificação/i)).toBeInTheDocument();
      expect(screen.getByText(/Identify an exact content URL hosted by this platform/i)).toBeInTheDocument();
    });
  });
});
