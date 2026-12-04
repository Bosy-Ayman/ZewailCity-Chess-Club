import { safeFetchJson } from './api';

describe('safeFetchJson weak-network behavior', () => {
  afterEach(() => jest.restoreAllMocks());

  test('retries transient GET failures with backoff and succeeds', async () => {
    jest.spyOn(global, 'fetch')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ ok: true, text: async () => '{"ok":true}' });
    jest.spyOn(global, 'setTimeout').mockImplementation((callback) => {
      callback();
      return 1;
    });
    await expect(safeFetchJson('/api/slow-read')).resolves.toEqual({ ok: true });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('does not retry mutations after an uncertain network failure', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new TypeError('offline'));
    await expect(safeFetchJson('/api/change', { method: 'POST', body: '{"value":1}' })).rejects.toThrow('Check your connection');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('coalesces simultaneous identical mutations to prevent double submits', async () => {
    let resolveFetch;
    const fetchPromise = new Promise(resolve => { resolveFetch = resolve; });
    jest.spyOn(global, 'fetch').mockReturnValue(fetchPromise);
    const first = safeFetchJson('/api/submit', { method: 'POST', body: '{"answer":1}' });
    const second = safeFetchJson('/api/submit', { method: 'POST', body: '{"answer":1}' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    resolveFetch({ ok: true, text: async () => '{"ok":true}' });
    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
  });
});
