import { Linking } from 'react-native';

export const CURRENT_BUILD_NUMBER = Number(process.env.EXPO_PUBLIC_APP_BUILD_ID || 0);
const VERSION_MANIFEST_URL =
  'https://github.com/tamilbrainindia-max/BookAWheel/releases/latest/download/version.json';

export interface AppUpdateInfo {
  hasUpdate: boolean;
  latestBuild: number;
  latestVersion: string;
  downloadUrl: string;
}

export async function checkForAppUpdate(app: 'customer' | 'driver'): Promise<AppUpdateInfo | null> {
  try {
    const res = await fetch(`${VERSION_MANIFEST_URL}?t=${Date.now()}`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      buildNumber?: number;
      version?: string;
      customerApkUrl?: string;
      driverApkUrl?: string;
    };
    const latestBuild = Number(data.buildNumber || 0);
    const downloadUrl =
      app === 'customer'
        ? data.customerApkUrl ||
          'https://github.com/tamilbrainindia-max/BookAWheel/releases/latest/download/BookAWheel-Customer.apk'
        : data.driverApkUrl ||
          'https://github.com/tamilbrainindia-max/BookAWheel/releases/latest/download/BookAWheel-Driver.apk';

    return {
      hasUpdate: latestBuild > CURRENT_BUILD_NUMBER,
      latestBuild,
      latestVersion: data.version || `1.0.${latestBuild}`,
      downloadUrl,
    };
  } catch {
    return null;
  }
}

export async function downloadAppUpdate(url: string) {
  await Linking.openURL(url);
}
