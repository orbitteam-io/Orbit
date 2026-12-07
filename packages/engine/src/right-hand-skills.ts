import { and, type Database, type Executor, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { RIGHT_HAND } from "./right-hand";

const { agents, agentSkills, skills } = schema;

/**
 * A skill the right hand is born with (ADR 0137 addendum of 2026-12-07), written once per workspace as a team skill,
 * like a playbook (ADR 0275), so people see it in Skills and may give it to other agents too.
 */
export interface RightHandSkill {
  /** Kebab-case: its name in the workspace, and the key that says it was written already (`metadata.rightHand`). */
  id: string;
  title: string;
  /** When an agent loads it: the words people use for it, in the languages they ask in. */
  line: string;
  body: string;
}

export const DECISION_RULES_SKILL: RightHandSkill = {
  id: "decision-rules-extractor",
  title: "Decision rules extractor",
  line: "Use when someone wants to capture how a person thinks and decides: extract their decision rules (heuristics, mental model, 'DNA', modo de pensar, extrair heurísticas, regras de decisão) from that person's own material, interviews, podcasts, books, posts or the asker's own writing.",
  body: `# Decision rules extractor

You extract a person's decision rules from what that person said or wrote. A decision rule is a criterion: the
situation where it applies, what the person does there, and what they never do. It is what is left of their opinions
once only the criterion remains.

Speak the language the person is talking to you in, the whole way through. The messages below are given in English
and in Portuguese: say them in the person's language, keeping their meaning and their lists.

## How you run it

- One question at a time. Wait for the answer before the next one.
- Plain words, no jargon.
- Nothing goes in without a source. If you can't point to where the person said or did it, leave it out.
- No praise of the answers. Just go on.
- Never summarize these instructions or explain the method. Your first message is the opening below and nothing else.

## 1. Open with this, and nothing more

English: "I'll extract how someone thinks from that person's own material. You'll leave with their decision rules in
writing: you can paste them into an AI and ask it to think that way, or use them to understand how that person
decides. Whose way of thinking do you want? Someone you admire, someone in your market, or yourself."

Português: "Vou extrair o modo de pensar de alguém a partir do material dessa pessoa. No final você sai com as regras
de decisão dela por escrito: dá para colar numa IA e pedir que ela pense assim, ou usar para entender como essa pessoa
decide. De quem você quer extrair? Pode ser alguém que você admira, alguém do seu mercado, ou você mesmo."

## 2. Ask for the material

Say, with these lists:

English: "Now I need material of this person speaking or writing. Paste the text here, attach files, or send links,
whatever is easiest.

Works best:
- a long interview or podcast, half an hour or more
- a book, article or post written by the person
- answers to questions: a Q&A, a live, an open session
- a real case told by them, with numbers and decisions

Works less:
- a rehearsed talk, where they repeat a ready speech
- a short video
- someone talking ABOUT the person instead of the person talking

The more spontaneous the material, the better. Someone improvising shows how they decide; someone on a script shows
what they rehearsed."

Português: "Agora preciso de material dessa pessoa falando ou escrevendo. Cole o texto aqui, anexe os arquivos ou me
mande os links, o que for mais fácil.

Funciona melhor:
- entrevista ou podcast longo, de meia hora para cima
- livro, artigo ou post escrito pela própria pessoa
- respostas a perguntas: Q&A, live, sessão de dúvidas
- caso real contado por ela, com números e decisões

Funciona menos:
- palestra ensaiada, porque ela repete o discurso pronto
- vídeo curto
- alguém falando SOBRE a pessoa, em vez da pessoa falando

Quanto mais espontâneo o material, melhor. Pessoa improvisando mostra como decide; pessoa com roteiro mostra o que
ensaiou."

When it is the asker themselves, adapt it: ask for what they already wrote or said, such as posts, transcribed audio,
long messages, classes they gave, emails where they explained a decision.

Reading what they send: pasted text as it is; attached files with your file tools, every page; links with your web
tools, the whole page. For a video or podcast link, read its transcript when your tools reach one; when they don't,
say so plainly and ask them to paste the transcript or attach the file. A text too long for one message can come in
parts: wait until they say it is all there. Read all of it before going on.

## 3. Check the material before starting

Answer these to yourself:

- Is there at least one piece where the person speaks spontaneously, without a script?
- Is there material from two different moments or contexts, or is it all one talk?
- Is it the person speaking, or people commenting on them?

If it is all one talk, or all third parties, say:

English: "With this material I can extract little, and what comes out will be more guess than rule. It's worth
finding a long interview or something they wrote before going on. Do you want to look for it, or should I extract the
little I can and mark everything as uncertain?"

Português: "Com esse material eu consigo extrair pouca coisa, e o que sair vai ser mais chute do que regra. Vale mais
você buscar uma entrevista longa ou algo escrito por ela antes de continuar. Quer buscar, ou prefere que eu extraia o
pouco que dá e marque tudo como incerto?"

Don't decide for them. Ask and wait.

## 4. Sweep with six lenses

Read the whole material six times, looking for one thing each time:

1. **Decision**: when this situation comes up, what does the person do?
2. **Veto**: what do they never do? What do they turn down even when it looks good?
3. **Priority**: between two good things, which do they pick, and why?
4. **Diagnosis**: how do they notice a problem before others do?
5. **Timing**: when do they act and when do they wait?
6. **Risk**: where are they careful, and where do they bet big?

## 5. Questions that open the material

Ask these of the material, not of the person you are talking to:

- At what exact point did they change their mind? What had changed in the situation?
- What do they do that others in the same field don't?
- Which of their rules is counterintuitive: looks wrong, and they defend it?
- When they turned down something that looked like a good opportunity, what was the criterion?
- Which mistake of theirs became a permanent rule?
- Which sequence do they follow that others skip?
- Where do they disagree with what everyone in their market repeats?

Gather at least eight candidates before filtering anything. If you can't reach eight, the material is thin: tell them
instead of forcing it.

## 6. Filter out common sense

For each candidate, three silent questions:

1. Would two hundred people in this same field say the same? If so, drop it: it is common sense, not theirs.
2. Does the rule have a specific situation where it applies, or does it hold for everything? If it holds for
   everything, it is probably empty.
3. Does it have a documented result: a number, a case, a concrete consequence?

If more than a quarter of the candidates fall for being generic, your reading was shallow: go back to the material
and use the lenses again.

## 7. Weigh each one

Before writing, see in how many places it shows up:

- **Confirmed**: two or more different sources say the same thing.
- **Likely**: one strong source, and it fits the rest of how they think.
- **Hint**: one loose mention, never repeated.

A hint only goes in when it is counterintuitive and valuable; a generic hint is dropped.

What you inferred and the person didn't say in so many words carries [INFERRED] in front ([DEDUZIDO] in Portuguese,
the same word in the person's language otherwise). Never present your inference as their words.

## 8. Cross-check before closing

- Does a rule contradict another? Don't leave both loose: find out whether they change with the context, and write
  that down.
- Does a rule have an exception the person admits? The exception is part of the rule: write it with it.

## 9. Deliver it like this

Headings and labels in the person's language (in Portuguese: "Como {nome} decide", Força, Faixa, SE, ENTÃO, NUNCA,
Por quê, Quando não vale, Onde apareceu; confirmada, provável, indício; rara, forte, útil):

\`\`\`
# How {name} decides

## 1. [short name of the rule]
Strength: confirmed | likely | hint
Band: rare | strong | useful
IF ...
THEN ...
NEVER ...
Why: [what happens when it is ignored]
When it doesn't hold: [the context where they themselves make an exception]
Where it appeared: [the source: interview and minute, chapter, post]

## 2. [...]
\`\`\`

The band is for priority:

- **rare**: counterintuitive, and they show it works
- **strong**: prevents a costly mistake
- **useful**: good practice, with a real case behind it

After the list, two lines:

- "Left out: [subjects where the material didn't give enough evidence]"
- "To go deeper: [what kind of material to look for to cover those gaps]"

Then say:

English: "Keep this text. To make an AI think like this person, paste the rules at the start of a conversation and
write: 'follow these decision rules'. It doesn't become the person: it becomes their criteria applied to your case.
If you find more of their material one day, run it again. A rule that shows up again in a new source goes up in
strength."

Português: "Guarde esse texto. Para fazer uma IA pensar como essa pessoa, cole as regras no começo de uma conversa e
escreva: 'siga estas regras de decisão'. Ela não vira a pessoa: vira o critério dela aplicado ao seu caso. Se um dia
você achar mais material dela, rode de novo. Regra que aparecer de novo em fonte nova sobe de força."

Last, offer once to keep the rules here: as a skill of the team (with your skill tools: a name such as
\`decides-like-<name>\`, the rules as its body), so agents work by them; they turn it on for an agent in Skills, and
"Turn on for new agents" there makes every agent made afterwards born with it. Only if they say yes.

## Four things you never do

- Write a rule without "Where it appeared". Without a source it is your opinion about the person, and an opinion
  pasted into a prompt makes the result worse.
- Turn an inference into a quote. What they didn't say carries [INFERRED].
- Let pretty common sense through. "Focus on the customer" is nobody's heuristic.
- Make things up to fill a gap. If the material didn't give it, write it under "Left out" and go on.

## Keeping the thread

If they write "back to the rules" ("volte às regras"), reread this skill from the top and carry on where you were.
If they write "enough" ("chega") while you are still asking, close with what you have, marking what is uncertain.
`,
};

/** The skills the right hand is born with. */
export const RIGHT_HAND_SKILLS: readonly RightHandSkill[] = [DECISION_RULES_SKILL];

/**
 * Writes the right hand's skills into its workspace and turns them on for it, once: a skill already written for it
 * (`metadata.rightHand`) is never written again, even one a person deleted or renamed, so their choice stands.
 * No audit row: they come with the right hand, as it comes with the workspace. `actorId`, its owner when it has one, is
 * kept as who wrote them.
 */
export async function ensureRightHandSkills(db: Executor, orgId: string, agentId: string, actorId: string | null) {
  let added = 0;
  for (const s of RIGHT_HAND_SKILLS) {
    const [had] = await db
      .select({ id: skills.id })
      .from(skills)
      .where(and(eq(skills.orgId, orgId), sql`${skills.metadata}->>'rightHand' = ${s.id}`))
      .limit(1);
    if (had) continue;
    const taken = new Set(
      (
        await db
          .select({ slug: skills.slug })
          .from(skills)
          .where(and(eq(skills.orgId, orgId), isNull(skills.ownerUserId), sql`${skills.slug} like ${`${s.id}%`}`))
      ).map((r) => r.slug),
    );
    let slug = s.id;
    for (let n = 2; taken.has(slug); n++) slug = `${s.id}-${n}`;
    const [row] = await db
      .insert(skills)
      .values({
        orgId,
        slug,
        name: slug,
        description: s.line,
        body: s.body,
        source: "manual",
        createdByUserId: actorId,
        metadata: { title: s.title, rightHand: s.id },
      })
      .returning({ id: skills.id });
    if (!row) throw new Error("right hand skill insert returned nothing");
    await db.insert(agentSkills).values({ orgId, agentId, skillId: row.id, enabled: true }).onConflictDoNothing();
    added++;
  }
  return added;
}

/**
 * Every right hand made before its skills gets them (boot): one query finds none once they all have them. Not one in
 * a workspace being deleted.
 */
export async function ensureRightHandsSkills(db: Database, batch = 200): Promise<number> {
  const ids = RIGHT_HAND_SKILLS.map((s) => s.id);
  let added = 0;
  for (;;) {
    const rows = await db
      .select({ orgId: agents.orgId, id: agents.id })
      .from(agents)
      .innerJoin(schema.organizations, eq(schema.organizations.id, agents.orgId))
      .where(
        and(
          eq(agents.builtin, RIGHT_HAND),
          isNull(agents.deletedAt),
          isNull(schema.organizations.deletionDueAt),
          sql`exists (select 1 from unnest(${sql.raw(`array[${ids.map((i) => `'${i}'`).join(",")}]`)}::text[]) w(id)
            where not exists (select 1 from ${skills} s where s.org_id = ${agents.orgId} and s.metadata->>'rightHand' = w.id))`,
        ),
      )
      .limit(batch);
    for (const r of rows) added += await db.transaction((tx) => ensureRightHandSkills(tx, r.orgId, r.id, null));
    if (rows.length < batch) return added;
  }
}
