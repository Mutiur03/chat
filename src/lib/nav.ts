import { router, type Href } from 'expo-router';

/** Opens a screen straight on top of the tabs, so switching chats beside the list does not pile them up. */
export function goTo(href: Href) {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(href);
}
