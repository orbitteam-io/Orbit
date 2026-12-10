import {
  HANDBOOK_QUESTIONS,
  type HandbookQuestion,
  keys,
  looksLikeWebsite,
  useStartHandbook,
} from "@cyryx-orbit/client";
import { assistantName } from "@cyryx-orbit/client/lib/right-hand";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { Button, Card, Text, useReducedMotion, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { chatHref } from "../links/logic";
import { useColors, useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { TextArea } from "../shared/TextArea";

/** Steps: the five questions, then the website. */
const STEPS = HANDBOOK_QUESTIONS.length + 1;

/**
 * "Build with Kepler" on the phone (ADR 0310, addendum of 2026-12-09), the web's dialog as a pushed screen: one
 * question at a time, every one optional, then the website; once started, Kepler's conversation takes its place.
 */
export function KeplerHandbookScreen() {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const assistant = assistantName(useDirectory().agents);
  const qc = useQueryClient();
  const toast = useToast();
  const failed = useErrorToast();
  const reduced = useReducedMotion();
  const start = useStartHandbook(orgId);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Partial<Record<HandbookQuestion, string>>>({});
  const [website, setWebsite] = useState("");
  const question = HANDBOOK_QUESTIONS[step];
  const answered = question ? !!answers[question]?.trim() : false;
  const badSite = !looksLikeWebsite(website);

  const begin = () => {
    if (badSite || start.isPending) return;
    start.mutate(
      { answers, website: website.trim() || null },
      {
        onSuccess: (out) => {
          void qc.invalidateQueries({ queryKey: keys.dms(orgId) });
          toast({ title: t("secondBrain.kepler.started", { assistant }), icon: "check" });
          router.replace(chatHref(out.channelId));
        },
        onError: failed,
      },
    );
  };

  return (
    <PushedLargeTitle title={t("secondBrain.kepler.cta", { assistant })} grouped>
      <View style={styles.in}>
        <Text variant="subhead" tone="muted">
          {t("secondBrain.kepler.intro", { assistant })}
        </Text>
        <View style={styles.progress} accessibilityRole="progressbar">
          <Text variant="footnote" tone="muted">
            {t("secondBrain.kepler.step", { n: step + 1, total: STEPS })}
          </Text>
          <View style={styles.dots}>
            {Array.from({ length: STEPS }, (_, i) => (
              <View
                // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed
                key={i}
                style={[styles.dot, { backgroundColor: i === step ? c.action : i < step ? c.faint : c.line2 }]}
              />
            ))}
          </View>
        </View>
        <Animated.View key={step} entering={reduced ? undefined : FadeIn}>
          <Card style={styles.card}>
            {question ? (
              <>
                <Text variant="title">{t(`secondBrain.kepler.q.${question}`)}</Text>
                <TextArea
                  value={answers[question] ?? ""}
                  onChangeText={(v) => setAnswers({ ...answers, [question]: v })}
                  placeholder={t(`secondBrain.kepler.example.${question}`)}
                  accessibilityLabel={t(`secondBrain.kepler.q.${question}`)}
                  maxLength={2000}
                  minHeight={96}
                  autoFocus
                />
              </>
            ) : (
              <>
                <Text variant="title">{t("secondBrain.kepler.website")}</Text>
                <TextArea
                  multiline={false}
                  minHeight={44}
                  value={website}
                  onChangeText={setWebsite}
                  onSubmitEditing={begin}
                  placeholder={t("secondBrain.kepler.websiteExample")}
                  accessibilityLabel={t("secondBrain.kepler.website")}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  maxLength={500}
                />
                {badSite ? (
                  <Text variant="small" style={{ color: c.warn }}>
                    {t("secondBrain.kepler.websiteBad")}
                  </Text>
                ) : null}
                <Text variant="label">{t("secondBrain.kepler.next")}</Text>
                <Text variant="footnote" tone="muted">
                  {t("secondBrain.kepler.nextText", { assistant })}
                </Text>
              </>
            )}
          </Card>
        </Animated.View>
        <View style={styles.acts}>
          {question ? (
            <Button
              variant={answered ? "primary" : "secondary"}
              size="md"
              wide
              label={t(answered ? "secondBrain.kepler.continue" : "secondBrain.kepler.skip")}
              onPress={() => setStep(step + 1)}
            />
          ) : (
            <Button
              variant="primary"
              size="md"
              wide
              label={t("secondBrain.kepler.start", { assistant })}
              loading={start.isPending}
              disabled={badSite}
              onPress={begin}
            />
          )}
          {step > 0 ? (
            <Button
              variant="text"
              size="md"
              wide
              label={t("secondBrain.kepler.back")}
              onPress={() => setStep(step - 1)}
            />
          ) : null}
        </View>
      </View>
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: 16, paddingTop: 4, gap: 16, paddingBottom: 32 },
  progress: { gap: 8 },
  dots: { flexDirection: "row", gap: 6 },
  dot: { flex: 1, height: 4, borderRadius: 2 },
  card: { padding: 16, gap: 12 },
  acts: { gap: 8 },
});
