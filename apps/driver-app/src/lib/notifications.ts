import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { apiRequest } from './api';

export const ALERT_CHANNEL_ID = 'bookawheel-driver-alerts';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function initNotifications(authToken?: string | null): Promise<boolean> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ALERT_CHANNEL_ID, {
        name: 'BookAWheel Driver Job Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 400, 200, 400, 200, 400],
        lightColor: '#f59e0b',
        sound: 'default',
        enableVibrate: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let granted = existing === 'granted';
    if (!granted) {
      const { status } = await Notifications.requestPermissionsAsync();
      granted = status === 'granted';
    }

    if (granted && authToken) {
      try {
        const deviceToken = await Notifications.getDevicePushTokenAsync();
        const fcmToken = typeof deviceToken.data === 'string' ? deviceToken.data : '';
        if (fcmToken.length >= 10) {
          await apiRequest('/api/v1/auth/fcm-token', authToken, {
            method: 'POST',
            body: JSON.stringify({ fcmToken }),
          });
        }
      } catch {
        // Fallback to local notifications if device FCM token unavailable
      }
    }
    return granted;
  } catch {
    return false;
  }
}

export async function notifyOutsideApp(title: string, body: string) {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: 'default',
        priority: Notifications.AndroidNotificationPriority.MAX,
        ...(Platform.OS === 'android' ? { channelId: ALERT_CHANNEL_ID } : {}),
      },
      trigger: null,
    });
  } catch {
    // Ignore if user denied notification permission
  }
}
