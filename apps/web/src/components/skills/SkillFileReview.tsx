import { Alert, Button, Field, Input, Textarea } from "@cyryx-orbit/ui";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readSkillFile, type SkillFile, skillFileLimits } from "./skill-file";

const copy = (language: string) =>
  language.startsWith("pt")
    ? {
        pick: "Importar SKILL.md",
        hint: "Use o arquivo da extensão do Orbit para Chrome.",
        review: "Revise as etapas e remova dados privados antes de salvar. Confira também quem poderá usar a skill.",
        invalid: "Confira o SKILL.md. Ele precisa de name em letras minúsculas com hífens, description e instruções.",
        large: "Use até 1 MB, com até 1.024 caracteres na descrição e 200.000 nas instruções.",
        metadata: "Este arquivo contém outros campos. Importe a pasta como .zip para mantê-los.",
        unreadable: "Não foi possível ler o arquivo. Escolha o SKILL.md de novo.",
      }
    : {
        pick: "Import SKILL.md",
        hint: "Use the file from the Orbit extension for Chrome.",
        review: "Review the steps and remove private data before saving. Check who will be able to use this skill.",
        invalid: "Check the SKILL.md file. It needs a lowercase, hyphenated name, a description and instructions.",
        large: "Use up to 1 MB, with up to 1,024 characters in the description and 200,000 in the instructions.",
        metadata: "This file has extra fields. Import its folder as a .zip to keep them.",
        unreadable: "Could not read this file. Choose the SKILL.md file again.",
      };

export function SkillFilePicker({
  onRead,
  reading,
  setReading,
}: {
  onRead: (file: SkillFile) => void;
  reading: boolean;
  setReading: (reading: boolean) => void;
}) {
  const { i18n } = useTranslation();
  const labels = copy(i18n.language);
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<Exclude<Awaited<ReturnType<typeof readSkillFile>>, SkillFile> | null>(null);
  return (
    <div className="sk-file-picker">
      <input
        ref={input}
        type="file"
        hidden
        accept=".md,text/markdown"
        aria-label={labels.pick}
        onChange={async (event) => {
          const element = event.currentTarget;
          const file = element.files?.[0];
          element.value = "";
          if (!file) return;
          setReading(true);
          setProblem(null);
          const result = await readSkillFile(file);
          // Closing the dialog or moving on to an AI draft cancels this read.
          if (input.current !== element) return;
          setReading(false);
          if (typeof result === "string") setProblem(result);
          else onRead(result);
        }}
      />
      <Button icon="upload" disabled={reading} loading={reading} onClick={() => input.current?.click()}>
        {labels.pick}
      </Button>
      {problem ? <Alert>{labels[problem]}</Alert> : <small className="muted">{labels.hint}</small>}
    </div>
  );
}

/** Show the Markdown source directly. A file selected for review cannot load remote images or run anything. */
export function SkillFileReview({ file, onChange }: { file: SkillFile; onChange: (file: SkillFile) => void }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <Alert tone="neutral">{copy(i18n.language).review}</Alert>
      <Field label={t("skills.name")} id="sk-file-title" example={file.name}>
        <Input
          value={file.title}
          maxLength={skillFileLimits.title}
          onChange={(e) => onChange({ ...file, title: e.target.value })}
        />
      </Field>
      <Field label={t("skills.description")} id="sk-file-description">
        <Textarea
          rows={2}
          value={file.description}
          maxLength={skillFileLimits.description}
          onChange={(e) => onChange({ ...file, description: e.target.value })}
        />
      </Field>
      <Field label={t("skills.body")} id="sk-file-body">
        <Textarea
          rows={7}
          spellCheck={false}
          value={file.body}
          maxLength={skillFileLimits.body}
          onChange={(e) => onChange({ ...file, body: e.target.value })}
        />
      </Field>
    </>
  );
}
