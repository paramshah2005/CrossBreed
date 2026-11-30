import { describe, expect, it } from 'vitest';
import { fetchPublicResource } from './capture.js';

describe('website capture network restrictions', () => {
  it.each(['http://127.0.0.1/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'file:///etc/passwd', 'http://user:pass@example.com/', 'http://example.com:8080/'])('rejects %s', async (url) => {
    await expect(fetchPublicResource(url)).rejects.toThrow();
  });
});
