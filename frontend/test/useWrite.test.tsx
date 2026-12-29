import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { PortalProvider } from '../src/session';
import { useWrite, type Write } from '../src/useWrite';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('화면이 다시 그려지기 전에 두 번 제출해도 한 번만 보내고, 보내는 중에는 처음으로 되돌리지 않는다', async () => {
  const fetch = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetch);
  let write!: Write;
  function Probe() { write = useWrite(() => undefined); return null; }
  render(<PortalProvider value={{ portal: 'terminal', expire: () => undefined } as never}><Probe /></PortalProvider>);
  await act(async () => {
    write.submit('approve', 'H-1', '/handovers/H-1/approve', {});
    write.reset();
    write.submit('approve', 'H-1', '/handovers/H-1/approve', {});
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(write.state.phase).toBe('sending');
});
