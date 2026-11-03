import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

import { AnimatedPressable } from '@/components/animated-pressable';
import { SelectChip } from '@/components/motion/select-chip';
import { Icon } from '@/components/Icon';
import { ReportEstimateSheet, type ReportTarget } from '@/components/report-estimate-sheet';
import { SourceSheet } from '@/components/source-sheet';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import { PaywallError } from '@/lib/api';
import { mealTypeForNow, type MealType } from '@/lib/db';
import { mealTotal, type MealTotalRow } from '@/lib/format-total';
import {
  confirmLogItem,
  logTextFood,
  messageForLogError,
  NeedsConfirmationError,
  questionChips,
  type TextLogItem,
  type TextLogQuestion,
  type TextLogResponse,
} from '@/lib/text-log';

// Provenance → pill colours (matches the spec + v3 warm/sage palette).
type Pill = { bg: string; fg: string; border?: string };
const NEUTRAL_PILL: Pill = { bg: C.card, fg: C.inkSoft, border: C.cardBorder };
const PROV_PILL: Record<string, Pill> = {
  verified:          { bg: C.greenSoft, fg: C.greenInk },
  ifct_verified:     { bg: C.greenSoft, fg: C.greenInk },   // same tier as USDA: a measured source
  expert_verified:   { bg: C.greenSoft, fg: C.greenInk },
  composed:          { bg: C.waterBlueSoft, fg: C.waterBlueInk },
  user_entry:        { bg: C.waterBlueSoft, fg: C.waterBlueInk },   // the user's own numbers
  user_recipe:       { bg: C.waterBlueSoft, fg: C.waterBlueInk },
  user_label:        { bg: C.waterBlueSoft, fg: C.waterBlueInk },   // the user's own label photo
  verified_packaged: NEUTRAL_PILL,
  ai_estimate:       { bg: C.amberSoft, fg: C.amberInk },
  analog_estimate:   { bg: C.amberSoft, fg: C.amberInk },
};
function pillFor(provenance: string): Pill {
  return PROV_PILL[provenance] ?? NEUTRAL_PILL;
}

const MEALS: MealType[] = ['breakfast', 'lunch', 'snack', 'dinner'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ─── One resolved item row ────────────────────────────────────────────────────

/**
 * A HELD item: the portion was implausibly large, so the backend computed the
 * number but did NOT write it. It must never just vanish — we show what we
 * worked out, say plainly that it is not logged yet, and offer both ways out.
 * Framed as a question about the amount, never as the user getting it wrong.
 */
function HeldRow({
  item,
  meal,
  onLogged,
}: {
  item: TextLogItem;
  meal: MealType;
  onLogged: () => void;
}) {
  const [busy, setBusy]   = useState(false);
  const [done, setDone]   = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(item.clarification ?? '');
  const [editing, setEditing] = useState(false);
  const [qtyDraft, setQtyDraft] = useState(String(item.qty));

  async function send(qty: number, confirmed: boolean) {
    if (!(item.canonical_food_id || item.user_food_id) || busy) return;
    setBusy(true);
    setError(null);
    try {
      await confirmLogItem({
        canonicalFoodId: item.canonical_food_id,
        userFoodId: item.user_food_id ?? null,
        qty, unit: item.unit, meal, confirmed,
      });
      setDone(true);
      onLogged();
    } catch (e) {
      if (e instanceof NeedsConfirmationError) {
        // The corrected amount is still implausible — ask again with the new number.
        setPrompt(e.clarification);
        setEditing(false);
      } else {
        setError(messageForLogError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <View style={s.row}>
        <View style={s.rowTop}>
          <Text style={s.name} numberOfLines={1}>{item.name}</Text>
          <Text style={s.heldDone}>Logged</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.row, s.heldRow]}>
      <View style={s.rowTop}>
        <View style={s.rowLeft}>
          <Text style={s.name} numberOfLines={1}>{item.name}</Text>
          <Text style={s.qty}>{item.qty} {item.unit}</Text>
        </View>
        <Text style={s.heldTag}>not logged yet</Text>
      </View>

      <Text style={s.heldPrompt}>{prompt}</Text>

      {editing ? (
        <View style={s.heldEditRow}>
          <TextInput
            style={s.heldInput}
            value={qtyDraft}
            onChangeText={setQtyDraft}
            keyboardType="numeric"
            autoFocus
            accessibilityLabel={`Amount of ${item.name}`}
          />
          <Text style={s.heldUnit}>{item.unit}</Text>
          <Pressable
            style={s.heldBtn}
            disabled={busy}
            onPress={() => {
              const n = parseFloat(qtyDraft);
              if (!Number.isFinite(n) || n <= 0) { setError('Enter an amount above zero.'); return; }
              send(n, false);   // corrected amount is re-checked, not force-logged
            }}
          >
            <Text style={s.heldBtnText}>Save</Text>
          </Pressable>
        </View>
      ) : (
        <View style={s.heldActions}>
          <Pressable style={s.heldBtn} onPress={() => send(item.qty, true)} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={s.heldBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>Yes, log it</Text>}
          </Pressable>
          <Pressable style={s.heldBtnGhost} onPress={() => setEditing(true)} disabled={busy}>
            <Text style={s.heldBtnGhostText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>Change amount</Text>
          </Pressable>
        </View>
      )}

      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}

/**
 * An ASK item: the word is ambiguous ("aloo bhaji": fritter or sabzi?), so the
 * backend logged nothing for it. The options are chips; a chip with a registry
 * row logs that row (/log/confirm), and "Something else" — every option with no
 * row — logs the word as an estimate (/log/text with skip_questions).
 */
function QuestionRow({
  item,
  question,
  meal,
  onLogged,
}: {
  item: TextLogItem;
  question: TextLogQuestion;
  meal: MealType;
  /** The row now in the diary, so the card can re-total the meal. */
  onLogged: (row: MealTotalRow) => void;
}) {
  const [busy, setBusy]       = useState<string | null>(null);
  const [done, setDone]       = useState<string | null>(null);
  const [error, setError]     = useState<string | null>(null);
  // A chosen row whose amount the server held as implausible: ask once more.
  const [held, setHeld]       = useState<{ id: string; label: string; prompt: string } | null>(null);

  const { choices, other: hasOther } = questionChips(question);

  async function pick(id: string, label: string, confirmed = false) {
    if (busy) return;
    setBusy(label);
    setError(null);
    try {
      const res = await confirmLogItem({ canonicalFoodId: id, qty: item.qty, unit: item.unit, meal, confirmed });
      setHeld(null);
      setDone(res.item ? `${cap(label)} · ${res.item.display_kcal}` : cap(label));
      onLogged({ kcal: res.item?.kcal ?? null, provenance: res.item?.provenance ?? null, band: res.item?.band ?? null });
    } catch (e) {
      if (e instanceof NeedsConfirmationError) setHeld({ id, label, prompt: e.clarification });
      else setError(messageForLogError(e));
    } finally {
      setBusy(null);
    }
  }

  async function other() {
    if (busy) return;
    setBusy('other');
    setError(null);
    try {
      const res = await logTextFood(`${item.qty} ${item.unit} ${question.term}`, meal, { skipQuestions: true });
      const first = res.items[0];
      if (res.logged || (res.food_log_ids?.length ?? 0) > 0) {
        setDone(first ? `${first.display_kcal} · ${first.badge}` : 'Logged');
        onLogged(first ?? { kcal: null });
      } else {
        setError(first?.clarification ?? 'Could not estimate that — try typing it with an amount.');
      }
    } catch (e) {
      setError(messageForLogError(e));
    } finally {
      setBusy(null);
    }
  }

  if (done) {
    return (
      <View style={s.row}>
        <View style={s.rowTop}>
          <View style={s.rowLeft}>
            <Text style={s.name} numberOfLines={1}>{item.name}</Text>
            <Text style={s.qty}>{done}</Text>
          </View>
          <Text style={s.heldDone}>Logged</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.row, s.heldRow]}>
      <View style={s.rowTop}>
        <View style={s.rowLeft}>
          <Text style={s.name} numberOfLines={1}>{item.name}</Text>
          <Text style={s.qty}>{item.qty} {item.unit}</Text>
        </View>
        <Text style={s.heldTag}>not logged yet</Text>
      </View>

      <Text style={s.heldPrompt}>{held ? held.prompt : question.question}</Text>

      {held ? (
        <View style={s.heldActions}>
          <Pressable style={s.heldBtn} onPress={() => pick(held.id, held.label, true)} disabled={busy !== null}>
            {busy ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={s.heldBtnText} numberOfLines={1}>Yes, log it</Text>}
          </Pressable>
          <Pressable style={s.heldBtnGhost} onPress={() => setHeld(null)} disabled={busy !== null}>
            <Text style={s.heldBtnGhostText} numberOfLines={1}>Back</Text>
          </Pressable>
        </View>
      ) : (
        <View style={s.askRow}>
          {choices.map((o) => (
            <SelectChip
              key={o.label}
              selected={busy === o.label}
              onPress={() => pick(o.canonicalFoodId, o.label)}
              disabled={busy !== null}
              style={s.mealChip}
              radius={Radius.pill}
              accessibilityLabel={`${item.name}: ${o.label}`}
            >
              <Text style={[s.mealText, busy === o.label && s.mealTextOn]}>{cap(o.label)}</Text>
            </SelectChip>
          ))}
          {hasOther ? (
            <SelectChip
              selected={busy === 'other'}
              onPress={other}
              disabled={busy !== null}
              style={s.mealChip}
              radius={Radius.pill}
              accessibilityLabel={`${item.name}: something else (estimate)`}
            >
              <Text style={[s.mealText, busy === 'other' && s.mealTextOn]}>Something else</Text>
            </SelectChip>
          ) : null}
        </View>
      )}

      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}

/** An AI-derived number the user may want to flag: the estimate tiers, or a
 *  verified food shown as a range (band low). Verified point values have
 *  nothing to report through this path — the number is the source's. */
function isEstimate(item: TextLogItem): boolean {
  return item.provenance === 'ai_estimate' || item.provenance === 'analog_estimate' || item.band === 'low';
}

function ResultRow({ item, onReport }: { item: TextLogItem; onReport?: () => void }) {
  const pill = pillFor(item.provenance);
  const [sheet, setSheet] = useState(false);
  return (
    <View style={s.row}>
      <View style={s.rowTop}>
        <View style={s.rowLeft}>
          <Text style={s.name} numberOfLines={1}>{item.name}</Text>
          <Text style={s.qty}>{item.qty} {item.unit}</Text>
        </View>
        {/* display_kcal is pre-formatted by the backend — render verbatim. */}
        <Text style={s.kcal}>{item.display_kcal}</Text>
      </View>

      <View style={s.metaRow}>
        {/* The badge opens where the number came from: source, credit, portion. */}
        <Pressable
          onPress={() => setSheet(true)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`${item.badge} — where this number comes from`}
          style={[s.pill, { backgroundColor: pill.bg }, pill.border ? { borderWidth: 1, borderColor: pill.border } : null]}
        >
          <Text style={[s.pillText, { color: pill.fg }]}>{item.badge}</Text>
        </Pressable>
        {item.needs_clarification ? (
          // Static state marker — this item needs clarification. Not tappable.
          <View style={s.verify}>
            <Text style={s.verifyText}>unverified</Text>
          </View>
        ) : null}
      </View>

      {item.modifier_note ? <Text style={s.modNote}>{item.modifier_note}</Text> : null}

      {/* Play AI-content policy: every AI estimate can be flagged in-app. */}
      {onReport ? (
        <Pressable onPress={onReport} hitSlop={8} style={s.reportBtn} accessibilityRole="button" accessibilityLabel={`Report the estimate for ${item.name}`}>
          <Text style={s.reportText}>Report this estimate</Text>
        </Pressable>
      ) : null}
      <SourceSheet item={sheet ? item : null} onClose={() => setSheet(false)} />
    </View>
  );
}

// ─── The card: input + meal chips + resolved results ──────────────────────────

/** Same cap the server enforces on /log/text (audit m3). */
const MAX_TEXT_CHARS = 500;

export function TextLogCard({
  onPaywall,
  onLogged,
  initialText,
  country,
}: {
  onPaywall: (e: PaywallError) => void;
  /** Called after a successful log so the caller can refresh the home ring. */
  onLogged?: () => void;
  /** Pre-filled text (e.g. the assistant's "Review & log" handoff) — auto-submitted once. */
  initialText?: string;
  /** Profile country, for the speech-recognition locale (IN → en-IN). */
  country?: string | null;
}) {
  const [text, setText] = useState(initialText ?? '');
  const [meal, setMeal] = useState<MealType>(() => mealTypeForNow());
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<TextLogResponse | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  // Diary row id per item, when the backend wrote one. food_log_ids is in the
  // order of the items it wrote: every item with a number that was not held
  // for confirmation (log_router._write_food_logs skips exactly those two).
  const logIdByIndex: (string | null)[] = [];
  if (result) {
    const ids = result.food_log_ids ?? [];
    let k = 0;
    for (const it of result.items) {
      const written = it.kcal != null && !it.requires_confirmation;
      logIdByIndex.push(written ? ids[k++] ?? null : null);
    }
  }
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [micPulse] = useState(() => new Animated.Value(1));
  const inputRef = useRef<TextInput>(null);

  // A REAL log happened only when the response actually resolved items. A zero-item
  // response ("No foods recognised") is a terminal state too, but it is NOT a log —
  // it must not lock the card. Gate the "logged" behaviour on this, never on
  // `result` alone (that wedged the form: button stuck on "Logged", no way to retry).
  const logged = !!result && result.items.length > 0;
  // Rows logged by ask-word chips since this result came back, by item index.
  // The server's total never saw them, so once any exists the card re-totals.
  const [answered, setAnswered] = useState<Record<number, MealTotalRow>>({});
  const anyAnswered = Object.keys(answered).length > 0;
  // Re-total on the card once a chip logged a row the server never saw, or while
  // every row is still an unanswered question ("Pick an option above").
  const total = result && (anyAnswered || (result.items.length > 0 && result.items.every((it) => it.question)))
    ? mealTotal(result.items.map((it, i) => answered[i] ?? it))
    : null;

  // Is there anything to clear? Drives the reset button's enabled state. Held
  // items live inside `result`, so a non-null result counts (zero-item, held, or
  // logged). Loading is handled separately — reset never touches an in-flight log.
  const canReset = text.length > 0 || result != null || error != null;

  // ── Voice (same wiring the old /ai/parse box used) ──────────────────────────
  useSpeechRecognitionEvent('start', () => setListening(true));
  useSpeechRecognitionEvent('end',   () => setListening(false));
  useSpeechRecognitionEvent('result', (event) => {
    // Populate the text input; the user reviews and taps "Log this meal".
    const transcript = event.results[0]?.transcript;
    if (transcript) {
      setText(transcript);
      setError(null);
    }
  });
  useSpeechRecognitionEvent('error', (event) => {
    setListening(false);
    if (event.error !== 'aborted') {
      setError("Couldn't hear that — try again.");
    }
  });

  useEffect(() => {
    return () => { ExpoSpeechRecognitionModule.abort(); };
  }, []);

  // Gentle pulse while listening.
  useEffect(() => {
    if (listening) {
      const anim = Animated.loop(
        Animated.sequence([
          Animated.timing(micPulse, { toValue: 0.4, duration: 600, useNativeDriver: true }),
          Animated.timing(micPulse, { toValue: 1,   duration: 600, useNativeDriver: true }),
        ]),
      );
      anim.start();
      return () => anim.stop();
    }
    micPulse.setValue(1);
  }, [listening, micPulse]);

  async function handleMicPress() {
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      return;
    }
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setError('Mic permission needed for voice.');
      return;
    }
    setError(null);
    const lang = country === 'IN' ? 'en-IN' : 'en-US';
    ExpoSpeechRecognitionModule.start({ lang, interimResults: true, continuous: false });
  }

  async function submit(override?: string) {
    const t = (override ?? text).trim();
    // A2: once items are actually LOGGED this meal is done — re-submitting would
    // write the same rows again AND spend another AI credit. Blocked until Done.
    // A zero-item result does NOT block (see `logged`): the user must be able to
    // edit and retry without leaving the screen.
    if (!t || loading || logged) return;
    setLoading(true);
    setError(null);
    try {
      const res = await logTextFood(t, meal);
      setResult(res);
      setAnswered({});
    } catch (e) {
      if (e instanceof PaywallError) onPaywall(e);
      // Every other failure names its class: refusal (the server's own words),
      // no connection, server error, or input we could not understand. One
      // "please try again" for all of them was wrong advice for most.
      else setError(messageForLogError(e));
    } finally {
      setLoading(false);
    }
  }

  // Reset to a fresh form — ONLY on the completed-log "Done" action. Never while
  // a log is in progress or if the user leaves without finishing: this screen is a
  // mounted tab, so an in-progress query or a typed-but-unlogged draft must survive
  // navigating away and back. Only tapping Done (which appears only after a
  // successful log) clears the input, result and total.
  function handleDone() {
    setText('');
    setResult(null);
    setAnswered({});
    setError(null);
    setMeal(mealTypeForNow());
    onLogged?.();
  }

  // Start over — works in every state (idle, zero-result, held, logged): wipe the
  // input, result, error and any held items, keep the selected meal chip, and
  // focus the input (clearing `result` re-enables the submit via `logged`). NEVER
  // runs mid-request — the `loading` guard leaves an in-flight log untouched, and
  // it does not call onLogged, so it never navigates away like "Done" does.
  function handleReset() {
    if (loading) return;
    setText('');
    setResult(null);
    setAnswered({});
    setError(null);
    // Focus after the clear commits. rAF, not an animation — reduced-motion-safe.
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  // Auto-submit a handed-off prefill once (assistant "Review & log").
  const autoDone = useRef(false);
  useEffect(() => {
    const t = (initialText ?? '').trim();
    if (t && !autoDone.current) {
      autoDone.current = true;
      setText(t);
      submit(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialText]);

  return (
    <View style={s.card}>
      <View style={s.cardHeader}>
        {/* Always-visible reset. Dimmed only when there's nothing to clear. */}
        <Pressable
          onPress={handleReset}
          disabled={!canReset}
          hitSlop={10}
          style={[s.resetBtn, !canReset && s.resetBtnDim]}
          accessibilityRole="button"
          accessibilityLabel="Start over"
          accessibilityState={{ disabled: !canReset }}
        >
          <Icon name="refresh" color={C.inkSoft} size={16} strokeWidth={2} />
        </Pressable>
      </View>
      <View style={s.inputRow}>
        <TextInput
          ref={inputRef}
          style={s.input}
          placeholder="e.g. 2 rotis and a katori of dal tadka"
          // C3: the placeholder stays LIGHT on purpose — it is an example, not
          // the label. An explicit label keeps it that way even if the screen
          // title ever moves, so the hint never has to double as the name.
          accessibilityLabel="What did you eat?"
          placeholderTextColor={C.inkFaint}
          // m3: the server refuses anything longer; stop at the same number here
          // so nobody types a paragraph only to be told it was too long.
          maxLength={MAX_TEXT_CHARS}
          value={text}
          // Keyboards auto-capitalise the first letter, and a capitalised bare word
          // ("Coffee") was false-negativing extraction — so don't capitalise. Editing
          // after a zero-item result clears that stale "not recognised" message.
          autoCapitalize="none"
          onChangeText={(v) => {
            setText(v);
            setError(null);
            if (result && result.items.length === 0) setResult(null);
          }}
          multiline
          returnKeyType="send"
          onSubmitEditing={() => submit()}
          submitBehavior="blurAndSubmit"
          editable={!loading}
        />
        <Animated.View style={{ opacity: listening ? micPulse : 1 }}>
          <Pressable
            style={[s.micBtn, listening && s.micBtnOn]}
            onPress={handleMicPress}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Stop voice input' : 'Log by voice'}
          >
            <Icon name="mic" color={listening ? '#fff' : C.inkFaint} size={18} strokeWidth={1.5} />
          </Pressable>
        </Animated.View>
      </View>

      <View style={s.mealRow}>
        {MEALS.map((m) => {
          const on = meal === m;
          return (
            <SelectChip key={m} selected={on} onPress={() => setMeal(m)} disabled={loading} style={s.mealChip} radius={Radius.pill}>
              <Text style={[s.mealText, on && s.mealTextOn]}>{cap(m)}</Text>
            </SelectChip>
          );
        })}
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}

      <AnimatedPressable
        style={s.submit}
        disabledOpacity={0.4}
        onPress={() => submit()}
        disabled={loading || !text.trim() || logged}
        accessibilityRole="button"
        accessibilityLabel={logged ? 'Already logged' : 'Log this meal'}
      >
        {loading ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text style={s.submitText}>{logged ? 'Logged' : 'Log this meal'}</Text>
        )}
      </AnimatedPressable>

      <ReportEstimateSheet target={reportTarget} onClose={() => setReportTarget(null)} />

      {result ? (
        <View style={s.results}>
          {result.items.length === 0 ? (
            <Text style={s.emptyNote}>No foods recognised — try rephrasing.</Text>
          ) : (
            result.items.map((item, i) =>
              item.question ? (
                <QuestionRow
                  key={`${item.name}-${i}`}
                  item={item}
                  question={item.question}
                  meal={meal}
                  // Not onLogged: that leaves the screen, and other words may still be asked.
                  // The diary signal already fired inside confirmLogItem / logTextFood.
                  onLogged={(row) => setAnswered((a) => ({ ...a, [i]: row }))}
                />
              ) : item.requires_confirmation ? (
                <HeldRow
                  key={`${item.name}-${i}`}
                  item={item}
                  meal={meal}
                  onLogged={() => onLogged?.()}
                />
              ) : (
                <ResultRow
                  key={`${item.name}-${i}`}
                  item={item}
                  onReport={isEstimate(item)
                    ? () => setReportTarget({ surface: 'text', logId: logIdByIndex[i] ?? null, itemName: item.name, itemKcal: item.kcal, provenance: String(item.provenance) })
                    : undefined}
                />
              ),
            )
          )}

          <View style={s.totalRow}>
            <Text style={s.totalLabel}>{cap(result.meal)} total</Text>
            {/* total.display is pre-formatted — render verbatim. */}
            <Text style={s.totalValue}>{total ? total.display : result.total.display}</Text>
          </View>

          {(total ? total.notCounted : result.total.unverified_items) > 0 ? (
            <Text style={s.unverified}>
              {total ? total.notCounted : result.total.unverified_items} item(s) couldn&apos;t be verified
            </Text>
          ) : null}

          <Text style={s.footer}>
            Every number shows how sure we are — verified, calculated, or estimated.
          </Text>

          {onLogged && (anyAnswered || result.items.some(
            (it) => it.kcal != null || it.requires_confirmation)) ? (
            <View style={s.doneRow}>
              <AnimatedPressable style={[s.done, s.doneFlex]} onPress={handleDone}>
                <Text style={s.doneText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>Done — back to home</Text>
              </AnimatedPressable>
              {/* Same reset action as the corner button — clears and stays here. */}
              <AnimatedPressable
                style={s.logAnother}
                onPress={handleReset}
                accessibilityRole="button"
                accessibilityLabel="Log another"
              >
                <Text style={s.logAnotherText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>Log another</Text>
              </AnimatedPressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.cardBorder,
    borderRadius: Radius.lg,
    padding: 16,
    ...Shadow.sm,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 8 },
  resetBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F0ECE3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtnDim: { opacity: 0.4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
    padding: 12,
    minHeight: 50,
    textAlignVertical: 'top',
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 14.5,
    color: C.ink,
  },
  micBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F0ECE3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtnOn: { backgroundColor: C.green },

  mealRow: { flexDirection: 'row', gap: 7, marginTop: 12 },
  mealChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: Radius.pill,
    backgroundColor: '#F1EEE8',
  },
  mealChipOn: { backgroundColor: C.green },
  mealText: { fontFamily: Fonts?.bodyMed ?? 'system', fontSize: 12.5, fontWeight: '500', color: C.inkSoft },
  mealTextOn: { color: '#fff' },

  error: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.red, marginTop: 10 },
  // Held item — amber (a question about the amount), never red (not an error).
  heldRow: {
    backgroundColor: C.amberSoft,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
  },
  heldTag: {
    fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 11, fontWeight: '600',
    color: C.amberInk,
  },
  heldPrompt: {
    fontFamily: Fonts?.body ?? 'system', fontSize: 13, lineHeight: 18,
    color: C.ink, marginTop: 6,
  },
  askRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  heldActions: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  heldEditRow: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  heldInput: {
    fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, color: C.ink,
    backgroundColor: C.card, borderRadius: Radius.sm, borderWidth: 1,
    borderColor: C.cardBorder, paddingHorizontal: 12, minWidth: 78, minHeight: 44,
  },
  heldUnit: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft },
  heldBtn: {
    backgroundColor: C.accent, borderRadius: Radius.md,
    paddingHorizontal: 16, minHeight: 44, alignItems: 'center', justifyContent: 'center',
  },
  heldBtnText: {
    fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: '#fff',
  },
  heldBtnGhost: {
    paddingHorizontal: 12, minHeight: 44, alignItems: 'center', justifyContent: 'center',
  },
  heldBtnGhostText: {
    fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.amberInk,
  },
  heldDone: {
    fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12.5, fontWeight: '600', color: C.greenInk,
  },

  submit: {
    backgroundColor: C.green,
    borderRadius: Radius.sm,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  submitDim: { opacity: 0.4 },
  submitText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: '#fff' },

  // Results
  results: { marginTop: 16, gap: 10 },
  emptyNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.inkSoft, textAlign: 'center', paddingVertical: 8 },

  row: {
    backgroundColor: '#FBF9F4',
    borderWidth: 1,
    borderColor: C.cardBorder,
    borderRadius: Radius.md,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 8,
  },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  rowLeft: { flex: 1, gap: 2 },
  name: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.inkStrong },
  qty: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft },
  kcal: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 14,
    fontWeight: '600',
    color: C.ink,
    textAlign: 'right',
    flexShrink: 0,
    fontVariant: ['tabular-nums'],
  },

  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  pill: { borderRadius: Radius.pill, paddingHorizontal: 9, paddingVertical: 3 },
  pillText: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  verify: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 2, paddingHorizontal: 2 },
  verifyText: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 11.5,
    fontWeight: '600',
    color: C.inkSoft,
  },
  modNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 11.5, color: C.inkSoft, lineHeight: 16 },
  reportBtn: { alignSelf: 'flex-start', marginTop: 6, paddingVertical: 2 },
  reportText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12, fontWeight: '600', color: C.inkSoft, textDecorationLine: 'underline' },

  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
    paddingTop: 12,
    marginTop: 2,
  },
  totalLabel: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.ink },
  totalValue: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.inkStrong, fontVariant: ['tabular-nums'] },

  unverified: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft },
  footer: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 12,
    color: C.inkSoft,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 2,
  },
  doneRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  done: {
    backgroundColor: C.greenSoft,
    borderWidth: 1,
    borderColor: 'rgba(76,124,99,0.22)',
    borderRadius: Radius.sm,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneFlex: { flex: 1 },
  doneText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.greenInk },
  logAnother: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: C.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logAnotherText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.inkSoft },
});
