import { expect, it } from 'vitest';
import { publicAddress } from './webTools';

it('opens public addresses only: pages must not lead the app into the user’s own network', () => {
  for (const x of ['https://example.org/a', 'http://8.8.8.8/']) expect(publicAddress(x)).toBe(x);
  for (const x of ['http://localhost:8080', 'http://127.0.0.1/', 'http://192.168.1.1/', 'http://10.0.0.2', 'http://172.20.0.1', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://2130706433/',
    'http://nas.local/', 'http://router/', 'https://user:pw@example.org/', 'file:///c:/x', 'javascript:alert(1)', 'nonsense', null])
    expect(publicAddress(x), String(x)).toBeNull();
});
