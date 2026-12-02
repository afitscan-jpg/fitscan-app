import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  DeviceEventEmitter,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmbientBackground } from '@/components/ambient-background';
import { Icon } from '@/components/Icon';
import { REONBOARD_EVENT } from '@/app/_layout';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import { getProfile, updateProfile, type Goal, type Profile } from '@/lib/db';
import { isFeedbackEnabled, setFeedbackEnabled, tap } from '@/lib/feedback';
import { getEntitlement, trialDaysLeft, type Entitlement } from '@/lib/entitlement';
import { deleteAccount, resetDeviceAfterDeletion } from '@/lib/account-delete';
import { getAuthState, type AuthState } from '@/lib/auth';
import { billingAvailable, openManageSubscription, storeHasPremium } from '@/lib/billing';
import { openLegal, PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { ensureSession, supabase } from '@/lib/supabase';

// ─── Display helpers ────────────────────────────────────────────────────────────

const COUNTRY_NAMES: Record<string, string> = {
  IN: 'India', US: 'United States', GB: 'United Kingdom', AU: 'Australia',
  CA: 'Canada', SG: 'Singapore', AE: 'UAE', PK: 'Pakistan', BD: 'Bangladesh',
  MY: 'Malaysia', NZ: 'New Zealand', ZA: 'South Africa',
};

function goalLabel(g?: Goal): string {
  if (g === 'lose')         return 'Lose weight';
  if (g === 'gain')         return 'Gain weight';
  if (g === 'build_muscle') return 'Build muscle';
  if (g === 'recomp')       return 'Lose fat + build muscle';
  return 'Maintain';
}

function proteinTarget(weight_kg: number | null | undefined, goal: Goal | undefined): number | null {
  if (weight_kg == null) return null;
  const factor =
    goal === 'build_muscle' || goal === 'recomp' ? 2.0 :
    goal === 'lose' ? 1.8 :
    goal === 'gain' ? 1.6 :
                      1.4;
  return Math.round((weight_kg * factor) / 5) * 5;
}

function planLabel(ent: Entitlement | null): string {
  if (!ent) return '—';
  if (ent.status === 'premium' || ent.is_premium) return 'Premium';
  if (ent.status === 'trial') {
    const days = trialDaysLeft(ent.trial_ends);
    return `Trial · ${days} ${days === 1 ? 'day' : 'days'} left`;
  }
  return 'Free';
}

function dietLabel(pref?: string): string | null {
  if (!pref) return null;
  const map: Record<string, string> = {
    vegetarian: 'Vegetarian', veg: 'Vegetarian', eggetarian: 'Eggetarian',
    non_veg: 'Non-vegetarian', vegan: 'Vegan',
  };
  return pref.split(',').map((p) => map[p] ?? p).join(', ');
}

// ─── Row ────────────────────────────────────────────────────────────────────────

function Row({ label, value, first }: { label: string; value: string; first?: boolean }) {
  return (
    <View style={[s.row, first && s.rowFirst]}>
      <Text style={s.rowLabel}>{label}</Text>
      <Text style={s.rowValue}>{value}</Text>
    </View>
  );
}

// ─── Screen ─────────────────────────────────────────────────────────────────────

export default function SettingsScreen() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ent, setEnt]         = useState<Entitlement | null>(null);
  // Google Play's view (this Google account holds premium), so Manage
  // subscription and the delete warning show even while the server catches up.
  const [storePremium, setStorePremium] = useState(false);
  const [auth, setAuth]       = useState<AuthState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy]       = useState(false);
  const [soundsOn, setSoundsOn] = useState(isFeedbackEnabled());
  const [countryOpen, setCountryOpen] = useState(false);

  // Change country without reinstalling. Persists to the profile and updates the
  // display immediately; the Add screen reloads the profile on focus, so the
  // quick-add presets and speech locale re-derive as soon as the user goes back.
  async function selectCountry(code: string) {
    setCountryOpen(false);
    if (!profile || code === profile.country) return;
    try {
      await updateProfile({ country: code });
      setProfile((p) => (p ? { ...p, country: code } : p));
      tap();
    } catch {
      Alert.alert('Could not update country', 'Please try again.');
    }
  }

  function toggleSounds(v: boolean) {
    setSoundsOn(v);
    void setFeedbackEnabled(v);
    if (v) tap(); // let them feel it turn on
  }

  useEffect(() => {
    getProfile()
      .then(setProfile)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Auth state on focus, so the account card reflects a create/sign-in that
  // happened on the /account screen we just returned from; the plan too, so a
  // purchase on /premium shows on return.
  useFocusEffect(useCallback(() => {
    getAuthState().then(setAuth).catch(() => {});
    getEntitlement().then((e) => { if (e) setEnt(e); }).catch(() => {});
    if (billingAvailable()) void storeHasPremium().then((v) => setStorePremium(v === true));
  }, []));

  const subscribed = ent?.status === 'premium' || storePremium;

  function handleRestartSetup() {
    Alert.alert(
      'Restart setup?',
      "We'll walk you through country and your goal again. Your logged food and history stay exactly as they are.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restart',
          onPress: async () => {
            setBusy(true);
            try {
              await updateProfile({ onboarded: false });
              DeviceEventEmitter.emit(REONBOARD_EVENT);
            } catch {
              setBusy(false);
              Alert.alert('Could not restart setup — please try again.');
            }
          },
        },
      ],
    );
  }

  // Anonymous users have server-side data too (every log is stored under their
  // anonymous id), so deletion is offered to everyone — but the words differ: an
  // anonymous user never made an "account" and must not be told they are
  // deleting one.
  const anon = auth?.isAnonymous !== false;
  const deleteLabel = anon ? 'Delete all my data' : 'Delete account';
  const deleteSub = anon
    ? "Permanently delete everything you've logged"
    : 'Permanently delete your account and every log';

  function handleSignOutFresh() {
    Alert.alert(
      'Sign out & start fresh?',
      'This starts a brand-new profile on this device. It does NOT delete anything from our servers — ' +
        (anon
          ? "what you've logged stays stored under your old anonymous id, just no longer visible here."
          : 'your account and its logs stay exactly as they are; sign in again to see them.') +
        (anon ? '\n\nTo erase it for good, use "Delete all my data" instead.' : '\n\nTo erase it for good, use "Delete account" instead.') +
        (subscribed
          ? '\n\nYour Premium subscription stays with this profile. On the new one, open Premium and tap "Restore purchases" to bring it over.'
          : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: anon ? 'Delete all my data instead' : 'Delete account instead', onPress: () => handleDeleteAccount() },
        {
          text: 'Start fresh',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await supabase.auth.signOut();
              await ensureSession();
              DeviceEventEmitter.emit(REONBOARD_EVENT);
            } catch {
              setBusy(false);
              Alert.alert('Could not sign out — please try again.');
            }
          },
        },
      ],
    );
  }

  // B4 — permanent deletion. The confirmation says what will happen; the result
  // says what DID happen. Four outcomes, never collapsed into "done":
  //   deleted → the device is cleared and the app restarts on a fresh profile
  //   failed  → nothing was deleted, and we say so
  //   unknown → we could not find out, and we say that instead of guessing
  //   partial → account gone, some rows left: reported, with what to do
  function handleDeleteAccount() {
    Alert.alert(
      anon ? 'Delete all your data?' : 'Delete your account?',
      (anon
        ? "This permanently deletes everything you've logged. There is no undo."
        : 'This deletes your account and every log permanently. There is no undo.') +
        "\n\nWe'll tell you whether it worked. If it can't be completed, nothing is deleted." +
        (subscribed
          ? '\n\nThis does NOT cancel your Google Play subscription — you would keep being charged. Cancel it first under "Manage subscription".'
          : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        ...(subscribed
          ? [{ text: 'Manage subscription', onPress: () => void openManageSubscription() }]
          : []),
        {
          text: 'Delete permanently',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            const outcome = await deleteAccount();
            if (outcome.kind === 'failed') {
              setBusy(false);
              Alert.alert('Not deleted', outcome.message);
              return;
            }
            if (outcome.kind === 'unknown') {
              setBusy(false);
              Alert.alert("Couldn't confirm", outcome.message);
              return;
            }
            // 'deleted' or 'partial': the account no longer exists either way.
            await resetDeviceAfterDeletion();
            DeviceEventEmitter.emit(REONBOARD_EVENT);
            if (outcome.kind === 'partial') {
              Alert.alert(anon ? 'Data deleted — one thing left' : 'Account deleted — one thing left', outcome.message);
            } else {
              Alert.alert(
                anon ? 'Data deleted' : 'Account deleted',
                anon
                  ? "Everything you logged has been permanently deleted. You're starting again with a fresh profile."
                  : "Your account and all of its data have been permanently deleted. You're starting again with a fresh anonymous profile.",
              );
            }
          },
        },
      ],
    );
  }

  const protein = proteinTarget(profile?.weight_kg, profile?.goal);
  const diet    = dietLabel(profile?.diet_preference);

  return (
    <View style={s.root}>
      <AmbientBackground />
      <SafeAreaView style={s.flex} edges={['top']}>
        <View style={s.header}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={s.backBtn} hitSlop={8}>
            <Icon name="chevL" color={C.ink} size={20} strokeWidth={2} />
          </Pressable>
          <Text style={s.title}>Settings</Text>
          <View style={s.backBtn} />
        </View>

        <ScrollView
          style={s.flex}
          contentContainerStyle={s.scroll}
          showsVerticalScrollIndicator={false}
        >
          {loading ? (
            <View style={s.loadingBox}>
              <ActivityIndicator color={C.green} />
            </View>
          ) : (
            <>
              {/* Account (auth-defer): a save-progress card while anonymous, a
                  compact signed-in row once a permanent account exists. */}
              {auth?.isAnonymous === false ? (
                <Pressable
                  style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                  onPress={() => router.push('/account' as never)}
                >
                  <View style={s.linkText}>
                    <Text style={s.actionText}>Account</Text>
                    <Text style={s.actionSub}>{auth.email ?? 'Signed in'}</Text>
                  </View>
                  <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
                </Pressable>
              ) : auth ? (
                <Pressable
                  style={({ pressed }) => [s.accountCard, pressed && s.pressed]}
                  onPress={() => router.push('/account' as never)}
                >
                  <View style={s.accountIcon}>
                    <Icon name="spark" color={C.greenInk} size={18} strokeWidth={2} />
                  </View>
                  <View style={s.accountText}>
                    <Text style={s.accountTitle}>Save your progress</Text>
                    <Text style={s.accountSub}>
                      Create a free account so your history is safe on any device.
                    </Text>
                  </View>
                  <Icon name="arrow" color={C.green} size={18} strokeWidth={2} />
                </Pressable>
              ) : null}

              <Text style={s.eyebrow}>Your profile</Text>
              <View style={s.card}>
                {/* Country is editable — tap to change without reinstalling. */}
                <Pressable
                  style={[s.row, s.rowFirst]}
                  onPress={() => setCountryOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Country, ${profile?.country ? (COUNTRY_NAMES[profile.country] ?? profile.country) : 'not set'}. Tap to change.`}
                >
                  <Text style={s.rowLabel}>Country</Text>
                  <View style={s.rowValueRow}>
                    <Text style={s.rowValue}>{profile?.country ? (COUNTRY_NAMES[profile.country] ?? profile.country) : '—'}</Text>
                    <Icon name="arrow" color={C.inkFaint} size={15} strokeWidth={2} />
                  </View>
                </Pressable>
                <Row label="Goal" value={goalLabel(profile?.goal)} />
                {diet ? <Row label="Diet" value={diet} /> : null}
                <Row
                  label="Daily target"
                  value={profile?.daily_target_kcal ? `${profile.daily_target_kcal.toLocaleString()} kcal` : '—'}
                />
                <Row
                  label="Maintenance"
                  value={profile?.maintenance_kcal ? `${profile.maintenance_kcal.toLocaleString()} kcal` : '—'}
                />
                {protein != null ? <Row label="Protein target" value={`${protein} g`} /> : null}
              </View>
              <Text style={s.langLine}>English — the AI understands Hindi and Hinglish input.</Text>

              <Text style={s.eyebrow}>Plan</Text>
              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => router.push('/premium' as never)}
              >
                <View style={s.linkText}>
                  <Text style={s.actionText}>{planLabel(ent)}</Text>
                  <Text style={s.actionSub}>
                    {ent && (ent.status === 'premium' || ent.is_premium)
                      ? 'Unlimited AI logging, insights & planner'
                      : 'Go Premium for unlimited AI, insights & planner'}
                  </Text>
                </View>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>
              {subscribed ? (
                <Pressable
                  style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                  onPress={() => void openManageSubscription()}
                  accessibilityRole="button"
                >
                  <View style={s.linkText}>
                    <Text style={s.actionText}>Manage subscription</Text>
                    <Text style={s.actionSub}>Cancel or change payment in Google Play</Text>
                  </View>
                  <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
                </Pressable>
              ) : null}

              <Text style={s.eyebrow}>Tracking</Text>
              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => router.push('/weight' as never)}
              >
                <View style={s.linkText}>
                  <Text style={s.actionText}>Weight tracker</Text>
                  <Text style={s.actionSub}>
                    {profile?.weight_kg != null
                      ? `Current ${(Math.round(profile.weight_kg * 10) / 10).toFixed(1)} kg · view trend`
                      : 'Log your weight and see your trend'}
                  </Text>
                </View>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>

              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => router.push('/progress-photos' as never)}
              >
                <View style={s.linkText}>
                  <Text style={s.actionText}>Progress Photos</Text>
                  <Text style={s.actionSub}>Private photo gallery — stays on your device</Text>
                </View>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>

              <Text style={s.eyebrow}>Data</Text>
              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => router.push('/data-sources' as never)}
              >
                <View style={s.linkText}>
                  <Text style={s.actionText}>Data sources</Text>
                  <Text style={s.actionSub}>Where each number comes from, and what the badges mean</Text>
                </View>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>

              <Text style={s.eyebrow}>Notifications</Text>
              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => router.push('/reminders' as never)}
              >
                <View style={s.linkText}>
                  <Text style={s.actionText}>Reminders</Text>
                  <Text style={s.actionSub}>Meals and water — gentle, only the ones you turn on</Text>
                </View>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>

              <View style={[s.actionBtn, s.linkRow]}>
                <View style={s.linkText}>
                  <Text style={s.actionText}>Sounds & haptics</Text>
                  <Text style={s.actionSub}>Gentle taps and a soft tick when you log — silent-switch aware</Text>
                </View>
                <Switch
                  value={soundsOn}
                  onValueChange={toggleSounds}
                  trackColor={{ true: C.green, false: '#D8D3C8' }}
                  accessibilityLabel="Sounds and haptics"
                />
              </View>

              <Text style={s.eyebrow}>Setup</Text>
              <Pressable
                style={({ pressed }) => [s.actionBtn, pressed && s.pressed]}
                onPress={handleRestartSetup}
                disabled={busy}
              >
                <Text style={s.actionText}>Restart setup</Text>
                <Text style={s.actionSub}>Re-run country and goal</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [s.actionBtn, pressed && s.pressed]}
                onPress={handleSignOutFresh}
                disabled={busy}
              >
                <Text style={[s.actionText, s.danger]}>Sign out &amp; start fresh</Text>
                <Text style={s.actionSub}>New profile on this device — nothing is deleted from our servers</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [s.actionBtn, pressed && s.pressed]}
                onPress={handleDeleteAccount}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={deleteLabel}
              >
                <Text style={[s.actionText, s.danger]}>{deleteLabel}</Text>
                <Text style={s.actionSub}>{deleteSub}</Text>
              </Pressable>

              {busy ? (
                <View style={s.busyRow}>
                  <ActivityIndicator color={C.green} size="small" />
                </View>
              ) : null}

              <Text style={s.eyebrow}>Legal</Text>
              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => void openLegal(PRIVACY_URL)}
                accessibilityRole="link"
              >
                <Text style={s.actionText}>Privacy policy</Text>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.actionBtn, s.linkRow, pressed && s.pressed]}
                onPress={() => void openLegal(TERMS_URL)}
                accessibilityRole="link"
              >
                <Text style={s.actionText}>Terms of use</Text>
                <Icon name="arrow" color={C.inkDim} size={18} strokeWidth={2} />
              </Pressable>

              <Text style={s.footnote}>
                Calibreta keeps you anonymous by default — no account needed.
              </Text>
            </>
          )}
        </ScrollView>
      </SafeAreaView>

      {/* Country picker — the only functional split is India vs. not (Indian
          quick-add presets + en-IN speech), but we list the common set. */}
      <Modal
        visible={countryOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCountryOpen(false)}
      >
        <Pressable style={s.modalBackdrop} onPress={() => setCountryOpen(false)}>
          <Pressable style={s.modalSheet} onPress={() => {}}>
            <Text style={s.modalTitle}>Country</Text>
            <Text style={s.modalSub}>Sets your quick-add foods and voice language.</Text>
            <ScrollView style={s.modalList} showsVerticalScrollIndicator={false}>
              {Object.entries(COUNTRY_NAMES).map(([code, name]) => {
                const on = profile?.country === code;
                return (
                  <Pressable
                    key={code}
                    style={s.pickRow}
                    onPress={() => selectCountry(code)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={[s.pickName, on && s.pickNameOn]}>{name}</Text>
                    {on ? <Icon name="check" color={C.green} size={18} strokeWidth={2.4} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root:   { flex: 1, backgroundColor: C.bg },
  flex:   { flex: 1 },
  scroll: { paddingHorizontal: 22, paddingBottom: 100, gap: 12 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: {
    flex: 1,
    textAlign: 'center',
    fontFamily: Fonts?.display ?? 'system',
    fontSize: 20,
    color: C.ink,
    letterSpacing: -0.3,
  },

  loadingBox: { paddingTop: 80, alignItems: 'center' },

  eyebrow: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: C.inkSoft,
    marginTop: 6,
    marginBottom: -2,
  },

  card: {
    backgroundColor: C.card,
    borderRadius: Radius.xl,
    padding: 16,
    ...Shadow.sm,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  rowFirst: { borderTopWidth: 0 },
  rowLabel: { fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.inkSoft },
  rowValue: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 14,
    fontWeight: '600',
    color: C.ink,
    fontVariant: ['tabular-nums'],
  },
  rowValueRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },

  // Country picker modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: C.card,
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
    maxHeight: '70%',
  },
  modalTitle: {
    fontFamily: Fonts?.displaySemi ?? 'system',
    fontSize: 18,
    fontWeight: '700',
    color: C.ink,
  },
  modalSub: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 13,
    color: C.inkSoft,
    marginTop: 4,
    marginBottom: 8,
  },
  modalList: { flexGrow: 0 },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  pickName: { fontFamily: Fonts?.body ?? 'system', fontSize: 15, color: C.ink },
  pickNameOn: { fontFamily: Fonts?.bodySemi ?? 'system', fontWeight: '700', color: C.greenInk },

  actionBtn: {
    backgroundColor: C.card,
    borderRadius: Radius.md,
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 48,
    justifyContent: 'center',
    gap: 2,
    ...Shadow.sm,
  },
  pressed:    { opacity: 0.85 },
  linkRow:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  linkText:   { flex: 1, gap: 2 },
  actionText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  actionSub:  { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft },
  danger:     { color: C.red },

  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    backgroundColor: C.greenSoft,
    borderWidth: 1,
    borderColor: 'rgba(76,124,99,0.22)',
    borderRadius: Radius.lg,
    paddingHorizontal: 15,
    paddingVertical: 15,
    ...Shadow.sm,
  },
  accountIcon: {
    width: 40, height: 40, borderRadius: 13, backgroundColor: C.card,
    alignItems: 'center', justifyContent: 'center',
  },
  accountText: { flex: 1, gap: 2 },
  accountTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.greenInk },
  accountSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 17 },

  busyRow: { alignItems: 'center', paddingVertical: 4 },

  footnote: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 12,
    color: C.inkSoft,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 6,
  },
  langLine: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 12.5,
    color: C.inkSoft,
    lineHeight: 18,
    marginTop: 8,
    marginLeft: 2,
  },
});
