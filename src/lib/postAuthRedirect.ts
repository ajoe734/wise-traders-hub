/**
 * 登入／註冊完成後要回到的站內頁面（例如結帳頁）。
 * 結帳頁把自己的網址存在這裡；Email 登入、Email 註冊、LINE 登入與 LINE 註冊
 * 四條路徑都必須讀同一個值，否則新訂閱者註冊完會被帶到戰情室而不是結帳頁。
 */
const KEY = 'redirect_after_login';

/** 只接受站內絕對路徑，拒絕 `//host`、`/\host` 與任何含協定的網址。 */
export function isSafeInternalPath(path: unknown): path is string {
  return typeof path === 'string'
    && path.startsWith('/')
    && !path.startsWith('//')
    && !path.startsWith('/\\');
}

export function savePostAuthRedirect(path: string): void {
  if (!isSafeInternalPath(path)) return;
  try { sessionStorage.setItem(KEY, path); } catch { /* storage 不可用時忽略 */ }
}

export function peekPostAuthRedirect(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return isSafeInternalPath(v) ? v : null;
  } catch { return null; }
}

/** 讀出並清除；不安全的值也一併清除並回傳 null。 */
export function consumePostAuthRedirect(): string | null {
  const v = peekPostAuthRedirect();
  try { sessionStorage.removeItem(KEY); } catch { /* noop */ }
  return v;
}
