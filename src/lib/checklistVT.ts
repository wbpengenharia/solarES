import type { Tables } from '@/integrations/supabase/types';

type ClienteTecnico = Pick<Tables<'clientes'>,
  'inversor' | 'potencia_kwp' | 'quantidade_placas' | 'login_inversor' | 'senha_inversor'>;
type InversorTecnico = Pick<Tables<'inversores'>,
  'inversor' | 'numero_serie' | 'potencia_kwp' | 'quantidade_placas' | 'marca_modulos' |
  'potencia_modulo_wp' | 'login_inversor' | 'senha_inversor'>;

export function getChecklistDados(
  cliente: ClienteTecnico | null,
  inversor: InversorTecnico | null,
): Record<string, string> {
  return {
    inversor_modelo: inversor?.inversor ?? cliente?.inversor ?? '',
    inversor_serie: inversor?.numero_serie ?? '',
    modulos_modelo: inversor?.marca_modulos ?? '',
    modulos_qtd: String(cliente?.quantidade_placas ?? inversor?.quantidade_placas ?? ''),
    modulo_potencia: String(inversor?.potencia_modulo_wp ?? ''),
    potencia_total: String(cliente?.potencia_kwp ?? inversor?.potencia_kwp ?? ''),
    monitoramento_login: inversor?.login_inversor ?? cliente?.login_inversor ?? '',
    monitoramento_senha: inversor?.senha_inversor ?? cliente?.senha_inversor ?? '',
  };
}

export function getSavedChecklistDados(report: unknown): Record<string, string> {
  if (!report || typeof report !== 'object' || !('dadosColetados' in report)) return {};
  const dados = report.dadosColetados;
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return {};
  return Object.fromEntries(Object.entries(dados).filter((entry): entry is [string, string] =>
    typeof entry[1] === 'string',
  ));
}
