import { describe, it, expect, beforeEach } from 'vitest';
import {
  isSafeInternalPath, savePostAuthRedirect, peekPostAuthRedirect, consumePostAuthRedirect,
} from '@/lib/postAuthRedirect';

const CHECKOUT = '/checkout/jian-team/42d5b2cd-2758-4425-b4ee-4c533da023d6?cycle=yearly';

describe('postAuthRedirect', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps the checkout path (with billing cycle) until it is consumed once', () => {
    savePostAuthRedirect(CHECKOUT);
    expect(peekPostAuthRedirect()).toBe(CHECKOUT);
    expect(consumePostAuthRedirect()).toBe(CHECKOUT);
    expect(consumePostAuthRedirect()).toBeNull();
  });

  it('rejects off-site targets', () => {
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '', null]) {
      expect(isSafeInternalPath(bad)).toBe(false);
    }
    sessionStorage.setItem('redirect_after_login', '//evil.example/x');
    expect(consumePostAuthRedirect()).toBeNull();
    expect(sessionStorage.getItem('redirect_after_login')).toBeNull();
  });
});
