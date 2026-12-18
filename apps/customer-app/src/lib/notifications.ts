import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

export const ALERT_CHANNEL_ID = 'bookawheel-alerts';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function initNotifications(): Promise<boolean> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ALERT_CHANNEL_ID, {
        name: 'BookAWheel Live Ride Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 350, 200, 350],
        lightColor: '#f59e0b',
        sound: 'default',
        enableVibrate: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    if (existing === 'granted') return true;
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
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
