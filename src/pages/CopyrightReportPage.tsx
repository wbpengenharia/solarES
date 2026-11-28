import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Sun,
  ShieldAlert,
  ShieldCheck,
  FileWarning,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  Loader2,
  Scale,
  Send,
  RotateCcw,
  ExternalLink,
  Info,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  validateCopyrightNotice,
  type CopyrightNoticeFormData,
} from '@/lib/validation/copyrightSchema';

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface FormState {
  content_url: string;
  rights_holder: string;
  claimant_capacity: 'owner' | 'authorized_agent';
  claimant_name: string;
  claimant_email: string;
  work_description: string;
  infringement_description: string;
  ownership_evidence: string;
  signature: string;
  good_faith: boolean;
  accuracy_declaration: boolean;
}

const initialFormState: FormState = {
  content_url: '',
  rights_holder: '',
  claimant_capacity: 'owner',
  claimant_name: '',
  claimant_email: '',
  work_description: '',
  infringement_description: '',
  ownership_evidence: '',
  signature: '',
  good_faith: false,
  accuracy_declaration: false,
};

interface IntakeResponse {
  notice_id?: string;
  status?: string;
  provisional?: boolean;
  error?: string;
}

export default function CopyrightReportPage() {
  const [formData, setFormData] = useState<FormState>(initialFormState);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [responseResult, setResponseResult] = useState<IntakeResponse | null>(null);

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setFormData((prev) => ({ ...prev, [key]: value }));
    if (formErrors[key]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  function handleReset() {
    setFormData(initialFormState);
    setFormErrors({});
    setServerError(null);
    setSubmitSuccess(false);
    setResponseResult(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);

    const validation = validateCopyrightNotice(formData);

    if (!validation.success) {
      setFormErrors(validation.errors || {});
      toast.error(validation.errorMessage || 'Corrija os erros apontados no formulário');

      const firstErrorField = Object.keys(validation.errors || {})[0];
      if (firstErrorField) {
        const elem = document.getElementById(firstErrorField);
        elem?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setFormErrors({});
    setLoading(true);

    try {
      const idempotencyKey = generateUuid();
      const payload: Record<string, unknown> = {
        content_url: validation.data!.content_url.trim(),
        rights_holder: validation.data!.rights_holder.trim(),
        claimant_capacity: validation.data!.claimant_capacity,
        claimant_name: validation.data!.claimant_name.trim(),
        claimant_email: validation.data!.claimant_email.trim(),
        work_description: validation.data!.work_description.trim(),
        infringement_description: validation.data!.infringement_description.trim(),
        ownership_evidence: validation.data!.ownership_evidence.trim(),
        signature: validation.data!.signature.trim(),
        good_faith: true,
        accuracy_declaration: true,
      };

      if (validation.data!.captcha_token) {
        payload.captcha_token = validation.data!.captcha_token;
      }

      const { data, error } = await supabase.functions.invoke('copyright-report', {
        body: payload,
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
      });

      if (error) {
        let msg = error.message;
        if (typeof (error as any).context?.json === 'function') {
          try {
            const errJson = await (error as any).context.json();
            if (errJson?.error) msg = errJson.error;
          } catch {
            // mantém mensagem base
          }
        }
        throw new Error(msg);
      }

      setResponseResult(data as IntakeResponse);
      setSubmitSuccess(true);
      toast.success('Notificação formal de violação enviada com sucesso!');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      const msg = err?.message || 'Não foi possível processar a denúncia. Tente novamente mais tarde.';
      setServerError(msg);
      toast.error(`Falha no envio da denúncia: ${msg}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Top Navigation Bar */}
      <header className="border-b border-border/60 bg-card/60 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-foreground hover:opacity-85 transition-opacity"
          >
            <div className="w-9 h-9 rounded-xl solar-gradient flex items-center justify-center shadow-sm">
              <Sun className="w-5 h-5 text-primary-foreground" />
            </div>
            <div className="flex flex-col">
              <span className="font-display font-bold text-sm tracking-tight leading-none">
                Solar Service CRM
              </span>
              <span className="text-[10px] text-muted-foreground font-mono">
                Compliance & Direitos Autorais
              </span>
            </div>
          </Link>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Voltar ao Login</span>
          </Link>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-8 md:py-12">
        {/* Success View */}
        {submitSuccess ? (
          <Card className="glass-card border-emerald-500/30 shadow-lg">
            <CardHeader className="text-center pb-4">
              <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto mb-4 text-emerald-500">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <Badge className="mx-auto mb-2 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                Notificação Registrada
              </Badge>
              <CardTitle className="font-display text-2xl font-bold">
                Denúncia de Violação Recebida
              </CardTitle>
              <CardDescription className="text-sm max-w-md mx-auto mt-2">
                Sua notificação formal de infração foi recebida e registrada em nossa fila de conformidade para isolamento preventivo.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6 pt-2">
              {responseResult?.notice_id && (
                <div className="bg-muted/60 border border-border rounded-xl p-4 text-center">
                  <span className="text-xs uppercase tracking-wider text-muted-foreground font-mono block mb-1">
                    Protocolo da Notificação (Notice ID)
                  </span>
                  <code className="text-sm sm:text-base font-mono font-semibold text-primary break-all">
                    {responseResult.notice_id}
                  </code>
                </div>
              )}

              <div className="space-y-3 text-sm text-muted-foreground bg-card/50 border border-border/80 rounded-xl p-4">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <p>
                    <strong className="text-foreground">Quarentena Preventiva:</strong> O arquivo apontado na notificação é submetido ao processo automatizado de restrição de acesso e retenção probatória.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <p>
                    <strong className="text-foreground">Contato e Notificação de Contra-Aviso:</strong> A equipe jurídica e o responsável pelo envio serão notificados pelo e-mail fornecido ({formData.claimant_email}).
                  </p>
                </div>
              </div>
            </CardContent>

            <CardFooter className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
              <Button
                variant="outline"
                onClick={handleReset}
                className="w-full sm:w-auto gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                Registrar Outra Denúncia
              </Button>
              <Button asChild className="w-full sm:w-auto">
                <Link to="/">Voltar ao Início</Link>
              </Button>
            </CardFooter>
          </Card>
        ) : (
          /* Form View */
          <div className="space-y-8">
            {/* Header / Intro */}
            <div className="text-center space-y-3">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/25 text-primary text-xs font-medium">
                <Scale className="w-3.5 h-3.5" />
                <span>Canal Formal de Direitos Autorais (Lei 9.610/98 & DMCA)</span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                Notificação de Violação de Direitos Autorais
              </h1>
              <p className="text-sm text-muted-foreground max-w-2xl mx-auto leading-relaxed">
                Utilize este formulário oficial para solicitar a quarentena e remoção de conteúdo hospedado em nossa plataforma que viole seus direitos de propriedade intelectual ou de terceiros por você representados.
              </p>
            </div>

            {/* Server Error Alert */}
            {serverError && (
              <Alert variant="destructive" className="border-destructive/60">
                <AlertCircle className="w-4 h-4" />
                <AlertTitle className="font-semibold">Erro ao enviar notificação</AlertTitle>
                <AlertDescription className="text-sm mt-1">{serverError}</AlertDescription>
              </Alert>
            )}

            {/* Main Form Card */}
            <Card className="glass-card shadow-sm">
              <form onSubmit={handleSubmit}>
                <CardContent className="space-y-8 pt-6">
                  {/* SEÇÃO 1: Conteúdo Infrator */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 pb-2 border-b border-border/80">
                      <FileWarning className="w-4 h-4 text-primary" />
                      <h2 className="font-display font-semibold text-base">
                        1. Localização do Conteúdo Infrator
                      </h2>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="content_url" className="text-sm font-medium">
                        URL do Conteúdo Hospedado <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="content_url"
                        name="content_url"
                        type="url"
                        placeholder="https://...supabase.co/storage/v1/object/public/documentos-clientes/..."
                        value={formData.content_url}
                        onChange={(e) => updateField('content_url', e.target.value)}
                        disabled={loading}
                        className={formErrors.content_url ? 'border-destructive' : ''}
                      />
                      {formErrors.content_url ? (
                        <p className="text-xs text-destructive">{formErrors.content_url}</p>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Informe a URL exata do arquivo ou objeto hospedado no Storage desta plataforma (buckets: documentos-clientes, contratos, assinaturas ou assets).
                        </p>
                      )}
                    </div>
                  </div>

                  {/* SEÇÃO 2: Titularidade dos Direitos */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 pb-2 border-b border-border/80">
                      <Scale className="w-4 h-4 text-primary" />
                      <h2 className="font-display font-semibold text-base">
                        2. Titularidade e Representação
                      </h2>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="rights_holder" className="text-sm font-medium">
                          Titular dos Direitos Autorais <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="rights_holder"
                          name="rights_holder"
                          placeholder="Nome da pessoa física ou razão social da empresa titular"
                          value={formData.rights_holder}
                          onChange={(e) => updateField('rights_holder', e.target.value)}
                          disabled={loading}
                          className={formErrors.rights_holder ? 'border-destructive' : ''}
                        />
                        {formErrors.rights_holder && (
                          <p className="text-xs text-destructive">{formErrors.rights_holder}</p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label className="text-sm font-medium">
                          Sua Relação com o Titular <span className="text-destructive">*</span>
                        </Label>
                        <RadioGroup
                          value={formData.claimant_capacity}
                          onValueChange={(val: 'owner' | 'authorized_agent') =>
                            updateField('claimant_capacity', val)
                          }
                          disabled={loading}
                          className="flex flex-col sm:flex-row gap-3 pt-1.5"
                        >
                          <div className="flex items-center space-x-2">
                            <RadioGroupItem value="owner" id="capacity_owner" />
                            <Label htmlFor="capacity_owner" className="cursor-pointer text-xs sm:text-sm font-normal">
                              Sou o titular direto (Autor/Dono)
                            </Label>
                          </div>
                          <div className="flex items-center space-x-2">
                            <RadioGroupItem value="authorized_agent" id="capacity_agent" />
                            <Label htmlFor="capacity_agent" className="cursor-pointer text-xs sm:text-sm font-normal">
                              Representante legal autorizado
                            </Label>
                          </div>
                        </RadioGroup>
                        {formErrors.claimant_capacity && (
                          <p className="text-xs text-destructive">{formErrors.claimant_capacity}</p>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="work_description" className="text-sm font-medium">
                        Descrição da Obra Original Protegida <span className="text-destructive">*</span>
                      </Label>
                      <Textarea
                        id="work_description"
                        name="work_description"
                        rows={3}
                        placeholder="Descreva detalhadamente a obra autoral (documento, foto, projeto arquitetônico/engenharia, manual, contrato, etc.)..."
                        value={formData.work_description}
                        onChange={(e) => updateField('work_description', e.target.value)}
                        disabled={loading}
                        className={formErrors.work_description ? 'border-destructive' : ''}
                      />
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Mínimo de 10 caracteres</span>
                        <span>{formData.work_description.length}/4000</span>
                      </div>
                      {formErrors.work_description && (
                        <p className="text-xs text-destructive">{formErrors.work_description}</p>
                      )}
                    </div>
                  </div>

                  {/* SEÇÃO 3: Provas da Violação */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 pb-2 border-b border-border/80">
                      <ShieldAlert className="w-4 h-4 text-primary" />
                      <h2 className="font-display font-semibold text-base">
                        3. Violação Alegada e Elementos de Prova
                      </h2>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="infringement_description" className="text-sm font-medium">
                        Descrição da Infração <span className="text-destructive">*</span>
                      </Label>
                      <Textarea
                        id="infringement_description"
                        name="infringement_description"
                        rows={3}
                        placeholder="Explique como o material hospedado infringe seus direitos autorais (reprodução não autorizada, uso comercial indevido, etc.)..."
                        value={formData.infringement_description}
                        onChange={(e) => updateField('infringement_description', e.target.value)}
                        disabled={loading}
                        className={formErrors.infringement_description ? 'border-destructive' : ''}
                      />
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Mínimo de 10 caracteres</span>
                        <span>{formData.infringement_description.length}/4000</span>
                      </div>
                      {formErrors.infringement_description && (
                        <p className="text-xs text-destructive">
                          {formErrors.infringement_description}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="ownership_evidence" className="text-sm font-medium">
                        Provas de Titularidade dos Direitos <span className="text-destructive">*</span>
                      </Label>
                      <Textarea
                        id="ownership_evidence"
                        name="ownership_evidence"
                        rows={3}
                        placeholder="Insira URLs de publicação original, número de registro autoral (ex: BN, INPI, CREA/CAU), declarações ou elementos comprobatórios de posse..."
                        value={formData.ownership_evidence}
                        onChange={(e) => updateField('ownership_evidence', e.target.value)}
                        disabled={loading}
                        className={formErrors.ownership_evidence ? 'border-destructive' : ''}
                      />
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Mínimo de 10 caracteres</span>
                        <span>{formData.ownership_evidence.length}/8000</span>
                      </div>
                      {formErrors.ownership_evidence && (
                        <p className="text-xs text-destructive">{formErrors.ownership_evidence}</p>
                      )}
                    </div>
                  </div>

                  {/* SEÇÃO 4: Dados de Contato e Assinatura */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 pb-2 border-b border-border/80">
                      <Info className="w-4 h-4 text-primary" />
                      <h2 className="font-display font-semibold text-base">
                        4. Dados de Contato e Assinatura
                      </h2>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="claimant_name" className="text-sm font-medium">
                          Nome Completo do Declarante <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="claimant_name"
                          name="claimant_name"
                          placeholder="Seu nome completo"
                          value={formData.claimant_name}
                          onChange={(e) => updateField('claimant_name', e.target.value)}
                          disabled={loading}
                          className={formErrors.claimant_name ? 'border-destructive' : ''}
                        />
                        {formErrors.claimant_name && (
                          <p className="text-xs text-destructive">{formErrors.claimant_name}</p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="claimant_email" className="text-sm font-medium">
                          E-mail Oficial para Notificações <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="claimant_email"
                          name="claimant_email"
                          type="email"
                          placeholder="seu.email@empresa.com"
                          value={formData.claimant_email}
                          onChange={(e) => updateField('claimant_email', e.target.value)}
                          disabled={loading}
                          className={formErrors.claimant_email ? 'border-destructive' : ''}
                        />
                        {formErrors.claimant_email && (
                          <p className="text-xs text-destructive">{formErrors.claimant_email}</p>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="signature" className="text-sm font-medium">
                        Assinatura Eletrônica (Nome Completo Legal) <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="signature"
                        name="signature"
                        placeholder="Digite seu nome completo como assinatura formal"
                        value={formData.signature}
                        onChange={(e) => updateField('signature', e.target.value)}
                        disabled={loading}
                        className={formErrors.signature ? 'border-destructive' : ''}
                      />
                      <p className="text-xs text-muted-foreground">
                        A digitação do seu nome completo neste campo constitui assinatura eletrônica vinculante perante a legislação aplicável.
                      </p>
                      {formErrors.signature && (
                        <p className="text-xs text-destructive">{formErrors.signature}</p>
                      )}
                    </div>
                  </div>

                  {/* SEÇÃO 5: Declarações Formais Obrigatórias */}
                  <div className="space-y-4 pt-2">
                    <div className="p-4 rounded-xl border border-border/80 bg-muted/40 space-y-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Declarações Legais Obrigatórias
                      </h3>

                      <div className="flex items-start space-x-3">
                        <Checkbox
                          id="good_faith"
                          checked={formData.good_faith}
                          onCheckedChange={(checked) =>
                            updateField('good_faith', checked === true)
                          }
                          disabled={loading}
                          className={formErrors.good_faith ? 'border-destructive' : ''}
                        />
                        <div className="grid gap-1 leading-none">
                          <Label
                            htmlFor="good_faith"
                            className="text-xs sm:text-sm font-normal text-foreground cursor-pointer leading-relaxed"
                          >
                            Declaro, de <strong className="font-semibold">boa-fé</strong>, que o uso do material protegido reportado não foi autorizado pelo titular dos direitos autorais, por seu agente ou pela lei.
                          </Label>
                          {formErrors.good_faith && (
                            <p className="text-xs text-destructive">{formErrors.good_faith}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-start space-x-3">
                        <Checkbox
                          id="accuracy_declaration"
                          checked={formData.accuracy_declaration}
                          onCheckedChange={(checked) =>
                            updateField('accuracy_declaration', checked === true)
                          }
                          disabled={loading}
                          className={formErrors.accuracy_declaration ? 'border-destructive' : ''}
                        />
                        <div className="grid gap-1 leading-none">
                          <Label
                            htmlFor="accuracy_declaration"
                            className="text-xs sm:text-sm font-normal text-foreground cursor-pointer leading-relaxed"
                          >
                            Declaro, sob as <strong className="font-semibold">penas da lei</strong> (incluindo responsabilidade por declaração falsa sob perjúrio), que as informações fornecidas nesta notificação são verdadeiras e que sou o titular ou estou expressamente autorizado a agir em seu nome.
                          </Label>
                          {formErrors.accuracy_declaration && (
                            <p className="text-xs text-destructive">{formErrors.accuracy_declaration}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>

                <CardFooter className="flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-border/80 pt-6">
                  <p className="text-xs text-muted-foreground text-center sm:text-left">
                    Todos os campos marcados com <span className="text-destructive">*</span> são de preenchimento obrigatório.
                  </p>

                  <div className="flex items-center gap-3 w-full sm:w-auto">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleReset}
                      disabled={loading}
                      className="w-full sm:w-auto"
                    >
                      Limpar
                    </Button>

                    <Button
                      type="submit"
                      disabled={loading}
                      className="w-full sm:w-auto min-w-[200px] gap-2"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Processando Envio...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          <span>Enviar Denúncia Formal</span>
                        </>
                      )}
                    </Button>
                  </div>
                </CardFooter>
              </form>
            </Card>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-border/60 py-6 text-center text-xs text-muted-foreground">
        <div className="max-w-4xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <span>&copy; {new Date().getFullYear()} Solar Service CRM. Todos os direitos reservados.</span>
          <div className="flex items-center gap-4">
            <span className="text-muted-foreground/80">Canal de Notificações DMCA &amp; Lei 9.610/98</span>
            <Link to="/" className="text-primary hover:underline">
              Acesso ao Sistema
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
