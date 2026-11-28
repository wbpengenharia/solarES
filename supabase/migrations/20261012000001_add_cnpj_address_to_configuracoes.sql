-- Migration: 20261012000001_add_cnpj_address_to_configuracoes.sql
-- Description: Add CNPJ and address fields to configuracoes table for LGPD/ECA compliance

ALTER TABLE public.configuracoes
  ADD COLUMN IF NOT EXISTS company_cnpj TEXT,
  ADD COLUMN IF NOT EXISTS company_address TEXT;

-- Update existing records with default values if needed
UPDATE public.configuracoes 
SET company_cnpj = COALESCE(company_cnpj, '00.000.000/0000-00'),
    company_address = COALESCE(company_address, 'Endereço não informado')
WHERE company_cnpj IS NULL OR company_address IS NULL;
