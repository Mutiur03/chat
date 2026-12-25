// How a browser tells about calls: sounds, the title of the tab and a popup. Phones have a call system for this.
import { useEffect } from 'react';

function useSound(file: string | null) {
  useEffect(() => {
    if (!file) return;
    const audio = new Audio(file);
    audio.loop = true;
    const play = () => void audio.play().catch(() => {}); // refused until the page was clicked once
    play();
    document.addEventListener('pointerdown', play);
    return () => {
      document.removeEventListener('pointerdown', play);
      audio.pause();
    };
  }, [file]);
}

/** Takes turns with the normal title of the tab, so it stands out between other tabs. */
function useTitle(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const normal = document.title;
    document.title = title;
    const timer = setInterval(() => {
      document.title = document.title === title ? normal : title;
    }, 1000);
    return () => {
      clearInterval(timer);
      document.title = normal;
    };
  }, [title]);
}

function usePopup(title: string | null, body: string) {
  useEffect(() => {
    if (!title || document.hasFocus() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    let popup: Notification;
    try {
      popup = new Notification(title, { body, requireInteraction: true });
    } catch {
      return; // Chrome on Android has the class but does not let pages use it
    }
    popup.onclick = () => {
      window.focus();
      popup.close();
    };
    return () => popup.close();
  }, [title, body]);
}

/** `incoming` is who calls, `dialing` whom I am calling while it rings there. */
export function useRinging(incoming: { title: string; video: boolean } | null, dialing: string | null) {
  useSound(incoming ? '/ringtone.mp3' : dialing ? '/dialtone.mp3' : null);
  useTitle(incoming ? `📞 ${incoming.title} is calling` : dialing ? `Calling ${dialing}…` : null);
  usePopup(incoming?.title ?? null, incoming?.video ? 'Incoming video call' : 'Incoming voice call');
}
