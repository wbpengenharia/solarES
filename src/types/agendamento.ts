import type { Tables } from '@/integrations/supabase/types';

export type Agendamento = Tables<'agendamentos'> & {
  cliente_nome?: string;
  equipe_nome?: string;
};
