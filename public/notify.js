// Phone / computer notifications that arrive even when Roof Center isn't open. Shared by the valet app and the office console.
window.DCPush = (() => {
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
    .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Request failed'); return d; });
  const toKey = b64 => { const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
  const deviceName = () => {
    const ua = navigator.userAgent;
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Device';
    const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    return [os, br].filter(Boolean).join(' · ');
  };
  let reg = null;
  const ready = (async () => {
    if (!('serviceWorker' in navigator)) return null;
    try { reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; } catch (e) { console.warn('[push] service worker', e); }
    navigator.serviceWorker.addEventListener('message', e => { if (e.data?.open) location.href = e.data.open; });
    return reg;
  })();

  // 'unsupported' | 'ios-install' (iPhone: must add to Home Screen first) | 'denied' | 'off' | 'on'
  async function state() {
    if (isIOS && !standalone) return 'ios-install';
    if (!supported) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    await ready;
    const sub = reg && await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  }
  async function enable() {
    if (!supported) throw new Error('This browser can\'t receive notifications.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked. Turn them on for this site in your phone or browser settings.' : 'Notifications were not allowed.');
    await ready;
    if (!reg) throw new Error('Could not start the notification service on this device.');
    const { publicKey } = await fetch('/api/push/key').then(r => r.json());
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey) {
      const cur = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      if (cur !== publicKey) { await sub.unsubscribe(); sub = null; }
    }
    if (!sub) {
      try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) }); }
      catch (e) { throw new Error(`This device couldn't sign up for notifications (${e.message}). On Android use Chrome; on iPhone open the app from the Home Screen icon. Then try again.`); }
    }
    await post('/api/push/subscribe', { subscription: sub.toJSON(), device: deviceName() });
    return 'on';
  }
  async function disable() {
    await ready;
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
    return 'off';
  }
  // Re-link this device to whoever is logged in now (shared phones), quietly
  async function refresh() { try { if (await state() === 'on') await enable(); } catch {} }
  const test = () => post('/api/push/test');
  const help = s => ({
    'ios-install': 'On iPhone, notifications only work from the Home Screen app: tap the Share button (square with the arrow) → “Add to Home Screen”, then open Roof Center from that icon and turn notifications on.',
    unsupported: 'This browser can\'t receive notifications. On Android use Chrome; on iPhone add the app to your Home Screen.',
    denied: 'Notifications are blocked for this site. Open your phone or browser settings, allow notifications for Roof Center, then come back.',
    off: 'Get an alert on this device for new pickups, schedule changes, messages, and a reminder before each pickup — even when the app is closed.',
    on: 'Notifications are on for this device.',
  }[s]);
  return { state, enable, disable, refresh, test, help, isIOS };
})();
