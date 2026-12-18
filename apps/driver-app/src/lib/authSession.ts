import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

const SESSION_KEY = 'bookawheel_driver_session_v1';

export interface SavedSession {
  token: string;
  name: string;
  phone: string;
}

export async function saveSession(session: SavedSession): Promise<void> {
  try {
    await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors on unsupported environments
  }
}

export async function loadSession(): Promise<SavedSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    return parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SESSION_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Prompts Android Fingerprint / Face / Device PIN-Pattern-Password to unlock a saved session.
 * If the phone has no screen lock configured at all, automatically unlocks.
 */
export async function authenticateWithDeviceLock(
  promptMessage = 'Unlock BookAWheel Driver'
): Promise<boolean> {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) {
      return true;
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      fallbackLabel: 'Use Phone PIN / Password',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return result.success;
  } catch {
    return true;
  }
}
