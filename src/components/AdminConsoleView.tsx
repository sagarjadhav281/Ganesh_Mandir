import React, { useEffect, useState } from 'react';
import { DEFAULT_MANDAL_CONFIG } from '../types';
import type { Language, MandalConfig } from '../types';
import { isOfficialUpiConfigured } from '../types';

interface Props {
  lang: Language;
  mandalConfig: MandalConfig;
  isAdmin: boolean;
  onLogin: (username: string, password: string) => Promise<void>;
  onSetPassword?: (newPassword: string) => Promise<void>;
  onRecover?: () => Promise<void>;
  onLogout: () => Promise<void>;
  onSaveMandalConfig: (config: MandalConfig) => Promise<void>;
}

function editableSettings(source: MandalConfig): MandalConfig {
  const value = { ...source };
  for (const key of ['regNumber', 'addressMr', 'addressEn', 'treasurerName', 'helplinePhone'] as const) {
    if (value[key] === DEFAULT_MANDAL_CONFIG[key]) value[key] = '';
  }
  return value;
}

function loginFailureMessage(error: unknown): string {
  const value = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : {};
  const code = typeof value.code === 'string' ? value.code : value.message;
  if (code === 'admin/username') return 'Username must be mandaladmin or the registered administrator email.';
  if (code === 'admin/config') return 'Administrator login is not configured on this deployment.';
  if (code === 'admin/identity') return 'This account is not the configured PostgreSQL administrator.';
  if (code === 'auth/weak-password') {
    return 'Initial administrator password must be at least 8 characters long.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'The administrator password is incorrect.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Password authentication is not available on this deployment. Check the PostgreSQL administrator configuration.';
  }
  if (typeof code === 'string' && /^auth\/[a-z0-9-]+$/.test(code)) return `Authentication error: ${code}`;
  return 'Unable to sign in. Please try again later.';
}

export function AdminConsoleView({
  lang,
  mandalConfig,
  isAdmin,
  onLogin,
  onSetPassword,
  onRecover,
  onLogout,
  onSaveMandalConfig,
}: Props) {
  const [username, setUsername] = useState('mandaladmin');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState(() => editableSettings(mandalConfig));
  const [attempts, setAttempts] = useState({ count: 0, since: 0 });

  useEffect(() => {
    setConfig(editableSettings(mandalConfig));
  }, [mandalConfig]);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const now = Date.now();
    if (attempts.count >= 5 && now - attempts.since < 60_000) {
      setPassword('');
      setMessage(
        lang === 'mr'
          ? 'कृपया एक मिनिट थांबून पुन्हा प्रयत्न करा.'
          : 'Please wait one minute before trying again.'
      );
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await onLogin(username, password);
      setAttempts({ count: 0, since: 0 });
    } catch (error) {
      setAttempts(
        now - attempts.since >= 60_000
          ? { count: 1, since: now }
          : { ...attempts, count: attempts.count + 1 }
      );
      setMessage(loginFailureMessage(error));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  const handlePasswordSetup = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onSetPassword || busy) return;
    if (newPassword.length < 8) {
      setPasswordMessage(
        lang === 'mr'
          ? 'पासवर्ड किमान ८ अक्षरांचा असावा.'
          : 'Password must be at least 8 characters long.'
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage(
        lang === 'mr'
          ? 'दोन्ही पासवर्ड जुळत नाहीत.'
          : 'New password and confirmation do not match.'
      );
      return;
    }
    setBusy(true);
    setPasswordMessage('');
    try {
      await onSetPassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage(
        lang === 'mr'
          ? '✅ mandaladmin साठी पासवर्ड यशस्वीरित्या सेट झाला आणि प्रशासक सत्र सुरू झाले!'
          : '✅ Password successfully set for mandaladmin and administrator session activated!'
      );
    } catch (error) {
      const errObj = error && typeof error === 'object' ? (error as { code?: string }) : {};
      if (errObj.code === 'auth/requires-recent-login') {
        setPasswordMessage(
          lang === 'mr'
            ? 'सुरक्षेसाठी कृपया लॉगआउट करून पुन्हा प्रशासकीय खात्याने लॉगिन करा आणि लगेच पासवर्ड सेट करा.'
            : 'For security, please sign out, sign back in as administrator, and then set your password immediately.'
        );
      } else if (errObj.code === 'auth/operation-not-allowed') {
        setPasswordMessage(
          lang === 'mr'
            ? 'server administrator configuration मध्ये Email/Password पर्याय सक्षम (Enable) करा.'
            : 'Please enable the Email/Password provider in server administrator configuration.'
        );
      } else {
        setPasswordMessage(loginFailureMessage(error));
      }
    } finally {
      setBusy(false);
    }
  };

  const fields: Array<[keyof MandalConfig, string, string]> = [
    ['cashCollectors', 'Cash collector names', 'Cash collectors (comma-separated names)'],
    ['mandalNameMr', 'मंडळाचे मराठी नाव', 'Mandal name in Marathi'],
    ['mandalNameEn', 'मंडळाचे इंग्रजी नाव', 'Mandal name in English'],
    ['regNumber', 'नोंदणी क्रमांक', 'Registration number'],
    ['addressMr', 'मराठी पत्ता', 'Address in Marathi'],
    ['addressEn', 'इंग्रजी पत्ता', 'Address in English'],
    ['festivalYear', 'उत्सव वर्ष', 'Festival year'],
    ['upiId', 'अधिकृत बँक UPI ID', 'Official bank UPI ID'],
    ['treasurerName', 'खजिनदाराचे नाव', 'Treasurer name'],
    ['helplinePhone', 'संपर्क क्रमांक', 'Contact number'],
  ];

  return (
    <section className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
      <h1 className="text-xl font-bold">
        {lang === 'mr' ? 'प्रशासकीय कक्ष' : 'Administrator console'}
      </h1>
      <p className="text-sm text-[#5a4138]">
        {lang === 'mr'
          ? 'केवळ अधिकृत mandaladmin (jadhavsagar281@gmail.com) खात्यासाठी. सत्र एक तासाने संपेल.'
          : 'For the authorized mandaladmin (jadhavsagar281@gmail.com) account. Sessions expire after one hour.'}
      </p>

      {!isAdmin ? (
        <div className="max-w-md space-y-5 bg-white border border-[#eadcca] rounded-2xl p-5 shadow-sm">
          <form onSubmit={login} className="space-y-4">
            <label className="block text-sm font-semibold">
              {lang === 'mr' ? 'वापरकर्तानाव किंवा ईमेल' : 'Username or Email'}
              <input
                autoComplete="username"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="mandaladmin"
                className="mt-1 block w-full border border-[#d8c7b2] rounded-lg p-3 font-normal"
              />
            </label>
            <label className="block text-sm font-semibold">
              {lang === 'mr' ? 'पासवर्ड' : 'Password'}
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 block w-full border border-[#d8c7b2] rounded-lg p-3 font-normal"
              />
            </label>
            <button
              disabled={busy}
              type="submit"
              className="w-full rounded-lg bg-[#a43700] hover:bg-[#8a2e00] text-white font-bold p-3 disabled:opacity-50 cursor-pointer"
            >
              {lang === 'mr' ? 'पासवर्डने लॉगिन करा' : 'Sign in with Password'}
            </button>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'टीप: प्रथमच लॉगिन करत असल्यास किमान ८ अक्षरांचा नवीन पासवर्ड टाकून लॉगिन करा; तो पासवर्ड आपल्या खात्यासाठी जतन होईल.'
                : 'Note: On your very first login, enter your chosen password (at least 8 characters) to initialize the administrator account.'}
            </p>
          </form>

          {onRecover && <button
            disabled={busy}
            type="button"
            className="block text-xs underline text-[#703b1e] cursor-pointer"
            onClick={async () => {
              setBusy(true);
              try {
                await onRecover();
              } catch {
                /* same response avoids account enumeration */
              } finally {
                setBusy(false);
                setMessage(
                  lang === 'mr'
                    ? 'खाते तयार असल्यास नोंदणीकृत ईमेलवर (jadhavsagar281@gmail.com) पासवर्ड रिसेट लिंक पाठवली आहे.'
                    : 'If the account is configured, a password reset link has been sent to jadhavsagar281@gmail.com.'
                );
              }
            }}
          >
            {lang === 'mr'
              ? 'ईमेलद्वारे पासवर्ड रिसेट लिंक मिळवा'
              : 'Send password reset link to registered email'}
          </button>}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-3 bg-white border border-[#eadcca] rounded-2xl p-4">
            <div className="text-sm">
              <span className="font-bold text-[#059669]">
                {lang === 'mr' ? '● प्रशासक सत्र सक्रिय' : '● Administrator Session Active'}
              </span>
              <span className="text-[#5a4138] ml-2">(mandaladmin / jadhavsagar281@gmail.com)</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="border border-[#d8c7b2] hover:bg-[#fff0d6] rounded-lg px-4 py-2 text-sm font-bold cursor-pointer"
            >
              {lang === 'mr' ? 'लॉगआउट' : 'Sign out'}
            </button>
          </div>

          {onSetPassword && (
            <form
              onSubmit={handlePasswordSetup}
              className="bg-white border border-[#eadcca] rounded-2xl p-5 space-y-4 shadow-sm"
            >
              <div>
                <h2 className="text-base font-bold text-[#55290f]">
                  {lang === 'mr'
                    ? 'प्रशासकीय पासवर्ड बदला (mandaladmin)'
                    : 'Update Administrator Password (mandaladmin)'}
                </h2>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block text-sm font-semibold">
                  {lang === 'mr' ? 'नवीन पासवर्ड' : 'New Password'}
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder={lang === 'mr' ? 'किमान ८ अक्षरे' : 'At least 8 characters'}
                    className="mt-1 block w-full border border-[#d8c7b2] rounded-lg p-2.5 font-normal"
                  />
                </label>
                <label className="block text-sm font-semibold">
                  {lang === 'mr' ? 'पासवर्डची पुष्टी करा' : 'Confirm New Password'}
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder={lang === 'mr' ? 'पुन्हा पासवर्ड टाका' : 'Re-enter password'}
                    className="mt-1 block w-full border border-[#d8c7b2] rounded-lg p-2.5 font-normal"
                  />
                </label>
              </div>
              <button
                disabled={busy}
                type="submit"
                className="rounded-lg bg-[#55290f] hover:bg-[#3a1b08] text-white text-sm font-bold px-4 py-2.5 disabled:opacity-50 cursor-pointer"
              >
                {lang === 'mr' ? 'पासवर्ड अद्ययावत करा' : 'Update Password'}
              </button>
              {passwordMessage && (
                <p role="status" aria-live="polite" className="text-sm font-medium text-[#703b1e]">
                  {passwordMessage}
                </p>
              )}
            </form>
          )}

          <form
            className="bg-white border border-[#eadcca] rounded-2xl p-5 space-y-4 shadow-sm"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!isOfficialUpiConfigured(config.upiId)) {
                setMessage(
                  lang === 'mr'
                    ? 'वैध अधिकृत बँक UPI ID प्रविष्ट करा.'
                    : 'Enter a valid official bank UPI ID.'
                );
                return;
              }
              setBusy(true);
              setMessage('');
              try {
                await onSaveMandalConfig(config);
                setMessage(lang === 'mr' ? 'तपशील जतन झाले.' : 'Settings saved.');
              } catch {
                setMessage(
                  lang === 'mr'
                    ? 'तपशील जतन करता आले नाहीत.'
                    : 'Settings could not be saved.'
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <h2 className="text-base font-bold text-[#55290f]">
              {lang === 'mr'
                ? 'मंडळाचे अधिकृत तपशील (Official Mandal Settings)'
                : 'Official Mandal Settings'}
            </h2>
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr'
                ? 'मंडळाचे खरे अधिकृत तपशीलच प्रविष्ट करा.'
                : 'Enter only the Mandal’s real official details.'}
            </p>
            {fields.map(([key, mr, en]) => (
              <label key={key} className="block text-sm font-semibold">
                {lang === 'mr' ? mr : en}
                <input
                  required
                  value={String(config[key] ?? '')}
                  onChange={(event) =>
                    setConfig((previous) => ({ ...previous, [key]: event.target.value }))
                  }
                  className="mt-1 block w-full border border-[#d8c7b2] rounded-lg p-3 font-normal"
                />
              </label>
            ))}
            <button
              disabled={busy}
              type="submit"
              className="rounded-lg bg-[#a43700] hover:bg-[#8a2e00] text-white font-bold p-3 disabled:opacity-50 cursor-pointer"
            >
              {lang === 'mr' ? 'अधिकृत तपशील जतन करा' : 'Save official settings'}
            </button>
          </form>
        </div>
      )}

      {message && (
        <p role="status" aria-live="polite" className="text-sm font-semibold text-[#a43700] bg-[#fff5e6] border border-[#e2c49f] rounded-xl p-3">
          {message}
        </p>
      )}
    </section>
  );
}
