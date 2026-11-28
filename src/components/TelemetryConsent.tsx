import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
  getTelemetryConsent, mountConsentedTelemetry, setTelemetryConsent,
  subscribeTelemetryConsent, type TelemetryProvider,
} from "@/lib/telemetry";

export default function TelemetryConsent({ provider }: { provider: TelemetryProvider }) {
  const consent = useSyncExternalStore(subscribeTelemetryConsent, () => getTelemetryConsent(provider.id));
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => mountConsentedTelemetry(provider), [provider]);

  function choose(choice: "granted" | "denied") {
    const saved = setTelemetryConsent(provider.id, choice);
    setError(!saved);
    if (saved) setEditing(false);
  }

  return (
    <>
      <Button variant="outline" size="sm" className="fixed bottom-3 left-3 z-50" onClick={() => setEditing(true)}>
        Privacidade
      </Button>
      {(consent === "unknown" || editing || error) && (
        <section role="region" aria-labelledby="telemetry-consent-title" className="fixed inset-x-3 bottom-14 z-[60] mx-auto max-w-xl rounded-lg border bg-background p-4 shadow-lg">
          <h2 id="telemetry-consent-title" className="font-semibold">Telemetria opcional</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Você permite que {provider.name} grave a navegação para melhorar o CRM?
            Campos e conteúdo do CRM serão ocultados. Recusar não limita o uso do sistema.
            Você pode revogar a permissão em Privacidade a qualquer momento.
          </p>
          <a href={provider.privacyUrl} target="_blank" rel="noopener noreferrer" className="text-sm underline">Política de privacidade</a>
          {error && <p role="alert" className="mt-2 text-sm">Não foi possível salvar a preferência. A gravação permanece desativada nesta aba.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => choose("denied")}>{consent === "granted" ? "Revogar permissão" : "Recusar"}</Button>
            <Button variant="outline" onClick={() => choose("granted")}>Permitir gravação</Button>
            {editing && consent !== "unknown" && !error && <Button variant="ghost" onClick={() => setEditing(false)}>Fechar</Button>}
          </div>
        </section>
      )}
    </>
  );
}
