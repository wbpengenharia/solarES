import { useState, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { Sun, LogIn, UserPlus, Eye, EyeOff, ShieldCheck, ShieldAlert, Calendar, CheckCircle2 } from 'lucide-react';
import {
  calculateAge,
  isValidCalendarDate,
  validateCadastroPayload,
  ECA_LGPD_DECLARATION_TEXT,
} from '@/lib/validation/cadastroSchema';

export default function Login() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nome, setNome] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [autodeclaracaoMenor, setAutodeclaracaoMenor] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Cálculo determinístico em tempo real no frontend
  const ageInfo = useMemo(() => {
    if (!dataNascimento || !isValidCalendarDate(dataNascimento)) {
      return { age: null, isMinor: false, isFuture: false };
    }
    try {
      const age = calculateAge(dataNascimento);
      return {
        age,
        isMinor: age >= 0 && age < 18,
        isFuture: age < 0,
      };
    } catch {
      return { age: null, isMinor: false, isFuture: false };
    }
  }, [dataNascimento]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    const cleanEmail = email.trim().toLowerCase();

    if (mode === 'signup') {
      const validation = validateCadastroPayload({
        nome,
        email: cleanEmail,
        password,
        dataNascimento,
        autodeclaracaoMenor,
      });

      if (!validation.success) {
        setFormErrors(validation.errors || {});
        toast.error(validation.errorMessage || 'Verifique os campos obrigatórios.');
        setLoading(false);
        return;
      }

      setFormErrors({});

      try {
        const { error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              nome: validation.data!.nome,
              data_nascimento: validation.data!.dataNascimento,
              idade: validation.age,
              autodeclaracao_menor: validation.data!.autodeclaracaoMenor,
            },
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) {
          toast.error(error.message);
        } else {
          toast.success('Conta criada com sucesso! Realizando login...');
          await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        }
      } catch (err: any) {
        toast.error('Erro de conexão: ' + (err.message || 'Verifique as credenciais'));
      }
    } else {
      setFormErrors({});
      try {
        const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (error) {
          toast.error('Email ou senha incorretos');
        } else {
          toast.success('Login realizado com sucesso!');
        }
      } catch (err: any) {
        toast.error('Erro ao conectar ao banco de autenticação.');
      }
    }
    setLoading(false);
  }

  function preencherMasterADM() {
    setEmail('adm@master.com');
    setPassword('123654');
    toast.info('Credenciais de ADM Master preenchidas! Clique em "Entrar no Sistema".');
  }

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-2xl solar-gradient flex items-center justify-center mx-auto mb-4 shadow-lg shadow-primary/20">
            <Sun className="w-9 h-9 text-primary-foreground" />
          </div>
          <h1 className="font-display text-3xl font-bold text-foreground">Solar Service</h1>
          <p className="text-muted-foreground mt-1 text-sm">CRM de Energia Solar & Gestão Operacional</p>
        </div>

        <div className="glass-card rounded-xl p-6 border border-border/80 shadow-xl">
          <div className="flex gap-1 mb-6 bg-muted/50 rounded-lg p-1">
            <button
              onClick={() => {
                setMode('login');
                setFormErrors({});
              }}
              className={`flex-1 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                mode === 'login' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LogIn className="w-4 h-4 inline mr-1.5" />Entrar
            </button>
            <button
              onClick={() => {
                setMode('signup');
                setFormErrors({});
              }}
              className={`flex-1 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                mode === 'signup' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <UserPlus className="w-4 h-4 inline mr-1.5" />Cadastrar
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <Label className="text-xs">Nome completo</Label>
                  <Input
                    value={nome}
                    onChange={e => {
                      setNome(e.target.value);
                      if (formErrors.nome) setFormErrors(p => ({ ...p, nome: '' }));
                    }}
                    placeholder="Seu nome"
                    required
                    className="mt-1"
                  />
                  {formErrors.nome && (
                    <p className="text-[11px] text-destructive mt-1 font-medium">{formErrors.nome}</p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-primary" />
                      Data de Nascimento (DOB) <span className="text-destructive">*</span>
                    </Label>
                    {ageInfo.age !== null && !ageInfo.isFuture && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-medium flex items-center gap-1 ${
                          ageInfo.isMinor
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                        }`}
                      >
                        {ageInfo.isMinor ? (
                          <>
                            <ShieldAlert className="w-2.5 h-2.5" />
                            {ageInfo.age} anos (Menor de 18)
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            {ageInfo.age} anos (Maior de idade)
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  <Input
                    type="date"
                    value={dataNascimento}
                    onChange={e => {
                      setDataNascimento(e.target.value);
                      if (formErrors.dataNascimento) setFormErrors(p => ({ ...p, dataNascimento: '' }));
                      if (formErrors.autodeclaracaoMenor) setFormErrors(p => ({ ...p, autodeclaracaoMenor: '' }));
                    }}
                    required
                    max={new Date().toISOString().split('T')[0]}
                    className="mt-1 font-mono text-xs"
                  />
                  {formErrors.dataNascimento && (
                    <p className="text-[11px] text-destructive mt-1 font-medium">{formErrors.dataNascimento}</p>
                  )}
                  {ageInfo.isFuture && (
                    <p className="text-[11px] text-destructive mt-1 font-medium">Data de nascimento não pode estar no futuro.</p>
                  )}
                </div>

                {/* Bloco de Proteção Legal ao Menor (ECA Digital & LGPD Art. 14) */}
                {ageInfo.isMinor && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 space-y-2.5 animate-in fade-in duration-200">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400 text-xs">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>Proteção ao Menor (ECA Digital & LGPD Art. 14)</span>
                    </div>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">
                      Detectamos que você possui {ageInfo.age} anos. O cadastro de menores de 18 anos exige salvaguarda específica e autodeclaração de autorização de seus pais ou responsáveis legais.
                    </p>
                    <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                      <Checkbox
                        id="autodeclaracaoMenor"
                        checked={autodeclaracaoMenor}
                        onCheckedChange={checked => {
                          setAutodeclaracaoMenor(Boolean(checked));
                          if (formErrors.autodeclaracaoMenor) setFormErrors(p => ({ ...p, autodeclaracaoMenor: '' }));
                        }}
                        className="mt-0.5 border-amber-500 data-[state=checked]:bg-amber-600"
                      />
                      <span className="text-[11px] text-foreground leading-snug font-medium select-none">
                        {ECA_LGPD_DECLARATION_TEXT}
                      </span>
                    </label>
                    {formErrors.autodeclaracaoMenor && (
                      <p className="text-[11px] text-destructive font-medium pt-1">
                        {formErrors.autodeclaracaoMenor}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            <div>
              <Label className="text-xs">Email</Label>
              <Input
                type="email"
                value={email}
                onChange={e => {
                  setEmail(e.target.value);
                  if (formErrors.email) setFormErrors(p => ({ ...p, email: '' }));
                }}
                placeholder="seu@email.com"
                required
                className="mt-1 font-mono text-xs"
              />
              {formErrors.email && (
                <p className="text-[11px] text-destructive mt-1 font-medium">{formErrors.email}</p>
              )}
            </div>

            <div>
              <Label className="text-xs">Senha</Label>
              <div className="relative mt-1">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => {
                    setPassword(e.target.value);
                    if (formErrors.password) setFormErrors(p => ({ ...p, password: '' }));
                  }}
                  placeholder="••••••••"
                  required
                  minLength={6}
                  className="pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {formErrors.password && (
                <p className="text-[11px] text-destructive mt-1 font-medium">{formErrors.password}</p>
              )}
            </div>

            <Button
              type="submit"
              className="w-full h-10 font-semibold"
              disabled={loading || (mode === 'signup' && ageInfo.isMinor && !autodeclaracaoMenor)}
            >
              {loading
                ? 'Autenticando...'
                : mode === 'login'
                ? 'Entrar no Sistema'
                : ageInfo.isMinor && !autodeclaracaoMenor
                ? 'Bloqueado (Autodeclaração Obrigatória)'
                : 'Criar Conta Master'}
            </Button>
          </form>

          {/* Quick Fill Button */}
          <div className="mt-4 pt-4 border-t border-border/60 space-y-2">
            <button
              type="button"
              onClick={preencherMasterADM}
              className="w-full py-1.5 px-3 rounded-lg bg-muted hover:bg-muted/80 text-muted-foreground text-[11px] font-medium flex items-center justify-center gap-1.5 transition-all"
            >
              Preencher campos (adm@master.com / 123654)
            </button>
          </div>

          {mode === 'login' && (
            <button
              type="button"
              onClick={async () => {
                if (!email) {
                  toast.error('Preencha o campo de email primeiro');
                  return;
                }
                const { error } = await supabase.auth.resetPasswordForEmail(email, {
                  redirectTo: `${window.location.origin}/reset-password`,
                });
                if (error) {
                  toast.error('Erro: ' + error.message);
                } else {
                  toast.success('Email de redefinição enviado! Verifique sua caixa de entrada.');
                }
              }}
              className="w-full text-xs text-primary hover:underline mt-3 text-center block"
            >
              Esqueceu a senha?
            </button>
          )}

          <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>Perfil com Acesso Total (Master Admin)</span>
          </div>
        </div>
      </div>
    </main>
  );
}
