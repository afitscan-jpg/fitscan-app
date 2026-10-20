import { useSyncExternalStore } from 'react';
import { useColorScheme as useRNColorScheme } from 'react-native';

// "Has the client hydrated?" as an external store: the server snapshot is false,
// the client snapshot is true, nothing ever changes, so no subscription. Same
// answer as the old mount effect, without a setState in an effect. Web only.
const noSubscribe = () => () => {};
const clientTrue = () => true;
const serverFalse = () => false;

/**
 * To support static rendering, this value needs to be re-calculated on the client side for web
 */
export function useColorScheme() {
  const hasHydrated = useSyncExternalStore(noSubscribe, clientTrue, serverFalse);

  const colorScheme = useRNColorScheme();

  if (hasHydrated) {
    return colorScheme;
  }

  return 'light';
}
