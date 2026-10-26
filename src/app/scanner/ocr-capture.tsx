// src/app/scanner/ocr-capture.tsx — "Snap the nutrition label" (label-photo
// fallback, phase 1). Reached from the not-found screen with the barcode.
//
//   capture  →  reading  →  review (edit per-100 numbers)  →  portion  →  logged
//
// The server reads the photo and owns the numbers; this screen lets the user
// check them against the pack. Confirm stays disabled until the numbers add up
// (4P + 4C + 9F within 20% of kcal) or the user says "the label really says
// this" — and never while a number is physically impossible. The saved product
// is private, and the next scan of this barcode answers from it.

import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { SelectChip } from '@/components/motion/select-chip';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import { isRetailGtin } from '@/lib/barcode';
import { mealTypeForNow, type MealType } from '@/lib/db';
import { logSuccess } from '@/lib/feedback';
import { useKeyboardHeight } from '@/lib/keyboard';
import {
  canConfirm, confirmLabel, energyCheck, hardProblems, labelErrorCopy, LabelRequestError, readLabel,
  type ConfirmedLabel, type LabelDraft, type LabelError, type LabelField, type LabelValues,
} from '@/lib/label';
import { afterLogSuccess } from '@/lib/success-moments';
import { confirmLogItem, NeedsConfirmationError } from '@/lib/text-log';

type Photo = { uri: string; width: number; height: number };
type Step =
  | { kind: 'capture' }
  | { kind: 'reading'; photo: Photo }
  | { kind: 'error'; error: LabelError; photo: Photo | null }
  | { kind: 'review'; draft: LabelDraft }
  | { kind: 'portion'; draft: LabelDraft; saved: ConfirmedLabel };

// The form: the eight numbers people check on a pack. Anything else the model
// read (added sugars, trans fat, cholesterol, polyols) is carried through as read.
const FORM: { key: LabelField; label: string; unit: 'kcal' | 'g' | 'mg' }[] = [
  { key: 'kcal', label: 'Energy', unit: 'kcal' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'carb', label: 'Carbohydrate', unit: 'g' },
  { key: 'sugars', label: '  of which sugars', unit: 'g' },
  { key: 'fat', label: 'Total fat', unit: 'g' },
  { key: 'sat_fat', label: '  of which saturated', unit: 'g' },
  { key: 'fibre', label: 'Dietary fibre', unit: 'g' },
  { key: 'sodium_mg', label: 'Sodium', unit: 'mg' },
];
const MEALS: MealType[] = ['breakfast', 'lunch', 'snack', 'dinner'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function toText(v: number | null | undefined): string {
  return v == null ? '' : String(v);
}
function parse(s: string): number | null {
  const t = s.replace(',', '.').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

export default function LabelCaptureScreen() {
  const { barcode: raw } = useLocalSearchParams<{ barcode?: string }>();
  const barcode = typeof raw === 'string' && isRetailGtin(raw) ? raw : null;
  const [step, setStep] = useState<Step>({ kind: 'capture' });

  async function send(photo: Photo) {
    if (!barcode) return;
    setStep({ kind: 'reading', photo });
    try {
      const draft = await readLabel(photo, barcode);
      setStep({ kind: 'review', draft });
    } catch (e) {
      const error: LabelError = e instanceof LabelRequestError ? e.detail : { kind: 'server' };
      setStep({ kind: 'error', error, photo });
    }
  }

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      <View style={s.header}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={s.backBtn} hitSlop={8}>
          <Icon name="chevL" color={C.ink} size={20} strokeWidth={2} />
        </Pressable>
        <Text style={s.headerTitle}>Nutrition label</Text>
        <View style={s.backBtn} />
      </View>
      {!barcode ? (
        <Message
          title="Scan the barcode first"
          body="Label photos are saved against the product's barcode. Scan it, then snap the label from there."
          primary={{ label: 'Type what it is', onPress: () => router.replace('/add') }}
        />
      ) : step.kind === 'capture' ? (
        <Capture onPhoto={send} />
      ) : step.kind === 'reading' ? (
        <View style={s.center}>
          <ActivityIndicator color={C.green} size="large" />
          <Text style={s.readingText}>Reading the label…</Text>
          <Text style={s.readingSub}>This takes a few seconds.</Text>
        </View>
      ) : step.kind === 'error' ? (
        <ErrorView step={step} onRetake={() => setStep({ kind: 'capture' })} onRetry={send} />
      ) : step.kind === 'review' ? (
        <Review draft={step.draft} onSaved={(saved) => setStep({ kind: 'portion', draft: step.draft, saved })} onRetake={() => setStep({ kind: 'capture' })} />
      ) : (
        <Portion saved={step.saved} />
      )}
    </SafeAreaView>
  );
}

// ── Capture ─────────────────────────────────────────────────────────────────

function Capture({ onPhoto }: { onPhoto: (p: Photo) => void }) {
  const [perm, requestPerm] = useCameraPermissions();
  const cam = useRef<CameraView>(null);
  const [busy, setBusy] = useState(false);

  async function shoot() {
    if (busy || !cam.current) return;
    setBusy(true);
    try {
      const pic = await cam.current.takePictureAsync({ quality: 0.9 });
      if (pic?.uri) onPhoto({ uri: pic.uri, width: pic.width, height: pic.height });
    } catch {
      Alert.alert("Couldn't take the photo", 'Try again, or pick one from your gallery.');
    } finally {
      setBusy(false);
    }
  }

  async function pick() {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    const a = res.canceled ? null : res.assets?.[0];
    if (a?.uri) onPhoto({ uri: a.uri, width: a.width, height: a.height });
  }

  if (!perm?.granted) {
    return (
      <Message
        title="Photograph the nutrition table"
        body="Calibreta needs the camera to read the label. You can also pick a photo you already took."
        primary={{ label: perm?.canAskAgain === false ? 'Pick a photo' : 'Allow camera', onPress: perm?.canAskAgain === false ? pick : requestPerm }}
        secondary={perm?.canAskAgain === false ? undefined : { label: 'Pick a photo instead', onPress: pick }}
      />
    );
  }

  return (
    <View style={s.flex}>
      <View style={s.cameraWrap}>
        <CameraView ref={cam} style={StyleSheet.absoluteFill} facing="back" />
        <View style={s.frame} pointerEvents="none" />
        <Text style={s.hint} pointerEvents="none">Fill the frame with the nutrition table</Text>
      </View>
      <View style={s.captureBar}>
        <Pressable onPress={pick} style={s.galleryBtn} accessibilityRole="button" accessibilityLabel="Pick a photo from your gallery" hitSlop={8}>
          <Icon name="image" color={C.ink} size={22} strokeWidth={1.8} />
        </Pressable>
        <Pressable onPress={shoot} disabled={busy} style={[s.shutter, busy && s.dim]} accessibilityRole="button" accessibilityLabel="Take the photo">
          <View style={s.shutterInner} />
        </Pressable>
        <View style={s.galleryBtn} />
      </View>
      <Text style={s.captureTip}>Hold the pack flat, in good light, without glare.</Text>
    </View>
  );
}

// ── Errors ──────────────────────────────────────────────────────────────────

function ErrorView({ step, onRetake, onRetry }: {
  step: { error: LabelError; photo: Photo | null }; onRetake: () => void; onRetry: (p: Photo) => void;
}) {
  const copy = labelErrorCopy(step.error);
  const typeIt = { label: 'Type what it is', onPress: () => router.replace('/add') };
  if (step.error.kind === 'offline' && step.photo) {
    const photo = step.photo;
    return <Message title={copy.title} body={copy.body} primary={{ label: 'Try again', onPress: () => onRetry(photo) }} secondary={typeIt} />;
  }
  if (step.error.kind === 'unreadable' || step.error.kind === 'server') {
    return <Message title={copy.title} body={copy.body} primary={{ label: 'Take another photo', onPress: onRetake }} secondary={typeIt} />;
  }
  return <Message title={copy.title} body={copy.body} primary={typeIt} />;
}

// ── Review ──────────────────────────────────────────────────────────────────

function Review({ draft, onSaved, onRetake }: {
  draft: LabelDraft; onSaved: (c: ConfirmedLabel) => void; onRetake: () => void;
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const [name, setName] = useState(draft.name ?? '');
  const [brand, setBrand] = useState(draft.brand ?? '');
  const [text, setText] = useState<Record<string, string>>(
    () => Object.fromEntries(FORM.map((f) => [f.key, toText(draft.values[f.key])])),
  );
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const { values, badNumber } = useMemo(() => {
    const v: LabelValues = { ...draft.values };
    let bad = false;
    for (const f of FORM) {
      const n = parse(text[f.key] ?? '');
      if (Number.isNaN(n)) bad = true;
      v[f.key] = Number.isNaN(n) ? null : n;
    }
    // Salt follows sodium when the user edits it, as on the server.
    if (v.sodium_mg != null) v.salt = Math.round(v.sodium_mg * 2.5) / 1000;
    return { values: v, badNumber: bad };
  }, [draft.values, text]);
  const problems = hardProblems(values);
  const check = energyCheck(values);
  const ready = !badNumber && canConfirm(values, name, override);
  const per = `per 100 ${draft.basis_unit}`;
  const problemFor = (k: LabelField) => problems.find((p) => p.field === k)?.message;

  async function save() {
    if (!ready || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await confirmLabel(draft, {
        name: name.trim(), brand: brand.trim() || null, values, override: check.status === 'mismatch' && override,
      });
      onSaved(saved);
    } catch (e) {
      const err: LabelError = e instanceof LabelRequestError ? e.detail : { kind: 'server' };
      setSaveError(err.kind === 'offline' ? "Couldn't reach us — try again; nothing you typed is lost." : labelErrorCopy(err).body);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={s.flex} contentContainerStyle={[s.reviewScroll, { paddingBottom: 32 + insets.bottom + keyboard }]} keyboardShouldPersistTaps="handled">
      <Text style={s.reviewTitle}>Check these against the pack</Text>
      <Text style={s.reviewSub}>
        {draft.read_basis === 'per_serve' && draft.serving
          ? `Read from the per ${draft.serving} ${draft.basis_unit} serving column, worked out ${per}.`
          : draft.read_basis === 'per_pack' && draft.pack
            ? `Read from the whole-pack column (${draft.pack} ${draft.basis_unit}), worked out ${per}.`
            : `Read from the ${per} column.`}
        {' '}Fix anything that doesn&apos;t match.
      </Text>
      {draft.notes.map((n) => <Text key={n} style={s.note}>{n}</Text>)}

      <View style={s.card}>
        <Text style={s.fieldLabel}>Name</Text>
        <TextInput style={s.textInput} value={name} onChangeText={setName} placeholder="e.g. Masala chips" placeholderTextColor={C.inkFaint} maxLength={80} />
        {!name.trim() ? <Text style={s.fieldNote}>Give it a name you&apos;ll recognise.</Text> : null}
        <Text style={[s.fieldLabel, s.mt]}>Brand (optional)</Text>
        <TextInput style={s.textInput} value={brand} onChangeText={setBrand} placeholderTextColor={C.inkFaint} maxLength={80} />
      </View>

      <View style={s.card}>
        <Text style={s.cardEyebrow}>{cap(per)}</Text>
        {FORM.map((f) => {
          const msg = problemFor(f.key);
          const isNaNText = Number.isNaN(parse(text[f.key] ?? ''));
          return (
            <View key={f.key} style={s.numRow}>
              <Text style={s.numLabel}>{f.label}</Text>
              <View style={s.numRight}>
                <TextInput
                  style={[s.numInput, (msg || isNaNText) && s.numInputFlag]}
                  value={text[f.key]}
                  onChangeText={(t) => setText((x) => ({ ...x, [f.key]: t }))}
                  keyboardType="decimal-pad"
                  placeholder="—"
                  placeholderTextColor={C.inkFaint}
                  accessibilityLabel={`${f.label.trim()} ${per}, ${f.unit}`}
                />
                <Text style={s.numUnit}>{f.unit}</Text>
              </View>
              {msg || isNaNText ? <Text style={s.fieldNote}>{isNaNText ? 'Enter a number.' : msg}</Text> : null}
            </View>
          );
        })}
        {problems.filter((p) => !FORM.some((f) => f.key === p.field)).map((p) => (
          <Text key={p.field + p.message} style={s.fieldNote}>{p.message}</Text>
        ))}
      </View>

      {check.status === 'mismatch' ? (
        // Not an error colour: most often one digit was misread (5↔8, a lost decimal).
        <View style={s.checkBox}>
          <Text style={s.checkTitle}>These numbers don&apos;t quite add up</Text>
          <Text style={s.checkBody}>
            The label says {check.label_kcal} kcal, but its protein, carbs and fat add up to about {check.expected_kcal}.
            Check those against the photo.
          </Text>
          <Pressable onPress={() => setOverride((o) => !o)} style={s.overrideRow} accessibilityRole="checkbox" accessibilityState={{ checked: override }}>
            <View style={[s.checkbox, override && s.checkboxOn]}>{override ? <Icon name="check" color="#fff" size={14} strokeWidth={2.4} /> : null}</View>
            <Text style={s.overrideText}>The label really says this</Text>
          </Pressable>
        </View>
      ) : check.status === 'ok' ? (
        <Text style={s.checkOk}>Energy adds up with protein, carbs and fat.</Text>
      ) : null}

      {saveError ? <Text style={s.saveError}>{saveError}</Text> : null}
      <Pressable onPress={save} disabled={!ready || saving} style={[s.primary, (!ready || saving) && s.dim]} accessibilityRole="button" accessibilityState={{ disabled: !ready || saving }}>
        {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Confirm</Text>}
      </Pressable>
      <Pressable onPress={onRetake} style={s.ghost} accessibilityRole="button">
        <Text style={s.ghostText}>Take another photo</Text>
      </Pressable>
      <Text style={s.privacy}>Saved to your foods only — nobody else sees it. The photo itself isn&apos;t kept.</Text>
    </ScrollView>
  );
}

// ── Portion + log ───────────────────────────────────────────────────────────

function Portion({ saved }: { saved: ConfirmedLabel }) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const unit = saved.basis_unit;
  const options: { key: string; label: string; qty: number; unit: string }[] = [];
  if (saved.portions.pack) options.push({ key: 'pack', label: `1 pack · ${saved.portions.pack} ${unit}`, qty: 1, unit: 'pack' });
  if (saved.portions.serving) options.push({ key: 'serving', label: `1 serving · ${saved.portions.serving} ${unit}`, qty: 1, unit: 'serving' });
  const [choice, setChoice] = useState<string>(options[0]?.key ?? 'amount');
  const [amount, setAmount] = useState(options.length ? '' : '100');
  const [meal, setMeal] = useState<MealType>(() => mealTypeForNow());
  const [busy, setBusy] = useState(false);

  const custom = parse(amount);
  const picked = options.find((o) => o.key === choice);
  const portion = picked ?? (custom != null && !Number.isNaN(custom) && custom > 0 ? { qty: custom, unit } : null);

  async function log(confirmed = false) {
    if (!portion || busy) return;
    setBusy(true);
    try {
      await confirmLogItem({ canonicalFoodId: null, userFoodId: saved.user_food_id, qty: portion.qty, unit: portion.unit, meal, confirmed });
      logSuccess();
      void afterLogSuccess();
      router.replace('/');
    } catch (e) {
      if (e instanceof NeedsConfirmationError) {
        Alert.alert('That is a lot', e.clarification, [
          { text: 'Change amount', style: 'cancel' },
          { text: 'Yes, log it', onPress: () => void log(true) },
        ]);
      } else {
        Alert.alert("Couldn't log it", 'It is saved to your foods — try logging again in a moment.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={s.flex} contentContainerStyle={[s.reviewScroll, { paddingBottom: 32 + insets.bottom + keyboard }]} keyboardShouldPersistTaps="handled">
      <View style={s.savedBadge}>
        <Icon name="check" color={C.greenInk} size={16} strokeWidth={2.4} />
        <Text style={s.savedBadgeText}>{saved.badge}</Text>
      </View>
      <Text style={s.reviewTitle}>{saved.name}</Text>
      <Text style={s.reviewSub}>Saved. Next time you scan it, it comes straight up. How much did you have?</Text>

      <View style={s.card}>
        <View style={s.chipRow}>
          {options.map((o) => (
            <SelectChip key={o.key} selected={choice === o.key} onPress={() => setChoice(o.key)} style={s.chip} radius={Radius.pill}>
              <Text style={[s.chipText, choice === o.key && s.chipTextOn]}>{o.label}</Text>
            </SelectChip>
          ))}
          <SelectChip selected={choice === 'amount'} onPress={() => setChoice('amount')} style={s.chip} radius={Radius.pill}>
            <Text style={[s.chipText, choice === 'amount' && s.chipTextOn]}>Amount in {unit}</Text>
          </SelectChip>
        </View>
        {choice === 'amount' ? (
          <View style={s.amountRow}>
            <TextInput style={s.numInput} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" autoFocus={options.length > 0} accessibilityLabel={`Amount in ${unit}`} />
            <Text style={s.numUnit}>{unit}</Text>
          </View>
        ) : null}
      </View>

      <View style={s.chipRow}>
        {MEALS.map((m) => (
          <SelectChip key={m} selected={meal === m} onPress={() => setMeal(m)} style={s.chip} radius={Radius.pill}>
            <Text style={[s.chipText, meal === m && s.chipTextOn]}>{cap(m)}</Text>
          </SelectChip>
        ))}
      </View>

      <Pressable onPress={() => log()} disabled={!portion || busy} style={[s.primary, (!portion || busy) && s.dim]} accessibilityRole="button">
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Log it</Text>}
      </Pressable>
      <Pressable onPress={() => router.replace('/')} style={s.ghost} accessibilityRole="button">
        <Text style={s.ghostText}>Just save it</Text>
      </Pressable>
    </ScrollView>
  );
}

// ── Shared message layout ───────────────────────────────────────────────────

function Message({ title, body, primary, secondary }: {
  title: string; body: string;
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
}) {
  return (
    <View style={s.center}>
      <View style={s.iconWrap}><Icon name="camera" color={C.green} size={30} strokeWidth={1.6} /></View>
      <Text style={s.msgTitle}>{title}</Text>
      <Text style={s.msgBody}>{body}</Text>
      <Pressable style={s.primary} onPress={primary.onPress} accessibilityRole="button">
        <Text style={s.primaryText}>{primary.label}</Text>
      </Pressable>
      {secondary ? (
        <Pressable style={s.ghost} onPress={secondary.onPress} accessibilityRole="button">
          <Text style={s.ghostText}>{secondary.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontFamily: Fonts?.display ?? 'system', fontSize: 18, color: C.ink },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 12 },
  iconWrap: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  msgTitle: { fontFamily: Fonts?.display ?? 'system', fontSize: 21, color: C.ink, textAlign: 'center' },
  msgBody: { fontFamily: Fonts?.body ?? 'system', fontSize: 15, color: C.inkSoft, textAlign: 'center', lineHeight: 22 },
  readingText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 16, fontWeight: '600', color: C.ink, marginTop: 8 },
  readingSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.inkSoft },

  cameraWrap: { flex: 1, marginHorizontal: 16, borderRadius: Radius.xl, overflow: 'hidden', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  frame: { width: '84%', aspectRatio: 0.8, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(255,255,255,0.9)' },
  hint: { position: 'absolute', top: 18, left: 16, right: 16, textAlign: 'center', color: '#fff', fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6 },
  captureBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingVertical: 16 },
  galleryBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card, ...Shadow.sm },
  shutter: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, borderColor: C.green, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card },
  shutterInner: { width: 54, height: 54, borderRadius: 27, backgroundColor: C.green },
  captureTip: { textAlign: 'center', fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, paddingBottom: 18 },
  dim: { opacity: 0.45 },

  reviewScroll: { paddingHorizontal: 18, paddingTop: 4, gap: 12 },
  reviewTitle: { fontFamily: Fonts?.display ?? 'system', fontSize: 22, color: C.ink },
  reviewSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.inkSoft, lineHeight: 20 },
  note: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, fontStyle: 'italic' },
  card: { backgroundColor: C.card, borderRadius: Radius.xl, padding: 16, gap: 4, ...Shadow.sm },
  cardEyebrow: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12, fontWeight: '600', color: C.inkSoft, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 },
  fieldLabel: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, fontWeight: '600', color: C.inkSoft },
  mt: { marginTop: 10 },
  textInput: { fontFamily: Fonts?.body ?? 'system', fontSize: 15.5, color: C.ink, borderWidth: 1, borderColor: C.cardBorder, borderRadius: Radius.sm, paddingHorizontal: 12, minHeight: 44, marginTop: 4 },
  fieldNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.amberInk, marginTop: 2 },
  numRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  numLabel: { fontFamily: Fonts?.body ?? 'system', fontSize: 15, color: C.ink, flexShrink: 1 },
  numRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  numInput: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15.5, color: C.ink, borderWidth: 1, borderColor: C.cardBorder, borderRadius: Radius.sm, paddingHorizontal: 10, minWidth: 84, minHeight: 44, textAlign: 'right', fontVariant: ['tabular-nums'] },
  numInputFlag: { borderColor: C.amberInk, backgroundColor: C.amberSoft },
  numUnit: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, width: 34 },

  checkBox: { backgroundColor: C.amberSoft, borderRadius: Radius.lg, padding: 14, gap: 8 },
  checkTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  checkBody: { fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.ink, lineHeight: 20 },
  overrideRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: C.ink },
  overrideText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: C.ink },
  checkOk: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.greenInk },
  saveError: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.amberInk },

  primary: { alignSelf: 'stretch', backgroundColor: C.green, borderRadius: Radius.md, minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 6, ...Shadow.md },
  primaryText: { color: '#fff', fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15.5, fontWeight: '600' },
  ghost: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  ghostText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  privacy: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, textAlign: 'center', lineHeight: 18 },

  savedBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: C.greenSoft, borderRadius: Radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  savedBadgeText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12.5, fontWeight: '600', color: C.greenInk },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderWidth: 1, borderColor: C.cardBorder, backgroundColor: C.card },
  chipText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.ink },
  chipTextOn: { color: '#fff' },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
});
