import { useId, type ReactNode } from "react";
import { CopyButton } from "../../components/copy-button.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../components/ui/tabs.js";
import { t } from "../../strings/index.js";

/** Commands somebody copies into a shell, so they are the same in every language. */
const curl = (address: string, body: object) =>
  `curl -H 'content-type: application/json' ${address} \\\n  -d '${JSON.stringify(body)}'`;

const scriptExample = (address: string) =>
  curl(address, {
    title: "Backup failed",
    description: "No space left on db1",
    id: "backup-db1",
  });

const agentExample = (address: string) =>
  [
    { id: "run-42", title: "Update the dependencies" },
    { id: "run-42", comment: "Tests pass, 3 files changed" },
    { id: "run-42", state: "solved" },
  ]
    .map((body) => curl(address, body))
    .join("\n\n");

const signExample = (address: string) =>
  [
    `BODY='{"title": "Backup failed"}'`,
    `SIGN=$(printf %s "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/.* //')`,
    `curl -H 'content-type: application/json' \\`,
    `  -H "x-hub-signature-256: sha256=$SIGN" ${address} -d "$BODY"`,
  ].join("\n");

function Example(props: { children: string }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <pre
        // Scrolls by keyboard too.
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {props.children}
      </pre>
      <CopyButton
        size="sm"
        value={props.children}
        label={t("incoming.guide.copy")}
      />
    </div>
  );
}

const Say = (props: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{props.children}</p>
);

/** What to do with an address, for each kind of sender. */
export function IncomingGuide(props: { address: string; hasSecret?: boolean }) {
  const { address, hasSecret } = props;
  const tab = "flex min-w-0 flex-col gap-3";
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Tabs defaultValue="script" className="min-w-0 gap-3">
        <TabsList className="w-full">
          <TabsTrigger value="script">{t("incoming.guide.script")}</TabsTrigger>
          <TabsTrigger value="service">
            {t("incoming.guide.service")}
          </TabsTrigger>
          <TabsTrigger value="agent">{t("incoming.guide.agent")}</TabsTrigger>
        </TabsList>
        <TabsContent value="script" className={tab}>
          <Say>{t("incoming.guide.script.text")}</Say>
          <Example>{scriptExample(address)}</Example>
          <Say>{t("incoming.guide.script.more")}</Say>
        </TabsContent>
        <TabsContent value="service" className={tab}>
          <Say>{t("incoming.guide.service.alerts")}</Say>
          <Say>{t("incoming.guide.service.chat")}</Say>
        </TabsContent>
        <TabsContent value="agent" className={tab}>
          <Say>{t("incoming.guide.agent.text")}</Say>
          <Example>{agentExample(address)}</Example>
        </TabsContent>
      </Tabs>
      {hasSecret && (
        <div className={tab}>
          <Say>{t("incoming.guide.sign")}</Say>
          <Example>{signExample(address)}</Example>
        </div>
      )}
    </div>
  );
}

/** The address, the only time it is shown, or the guide alone. */
export function IncomingAddress(props: {
  name: string;
  /** Left out, it isn't known any more. */
  address?: string;
  hasSecret?: boolean;
  onClose: () => void;
}) {
  const { address, name } = props;
  const id = useId();
  const stands = t("incoming.address.placeholder");
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
        // A click beside it would lose the address for good.
        onInteractOutside={(event) => address && event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="pr-6 leading-tight">
            {t(address ? "incoming.address.title" : "incoming.guide.title", {
              name,
            })}
          </DialogTitle>
          <DialogDescription>
            {address
              ? t("incoming.address.description")
              : t("incoming.guide.description", { address: stands })}
          </DialogDescription>
        </DialogHeader>
        {address && (
          <div className="grid gap-1.5">
            <Label htmlFor={id}>{t("incoming.address")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id={id}
                readOnly
                value={address}
                className="min-w-0 flex-1 basis-56 font-mono text-xs"
                onFocus={(event) => event.target.select()}
              />
              <CopyButton
                variant="default"
                value={address}
                label={t("incoming.address.copy")}
              />
            </div>
          </div>
        )}
        <IncomingGuide
          address={address ?? stands}
          hasSecret={props.hasSecret}
        />
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            {t("incoming.address.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
