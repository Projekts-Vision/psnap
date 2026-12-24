import { chromeTabsAdapter, type ActiveTabInfo } from '@/platform/chrome';

export function buildExtensionPagePath(
  page: 'studio.html' | 'library.html' | 'options.html',
  params?: Record<string, string | undefined>,
): string {
  if (!params) return page;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value.length > 0) {
      search.set(key, value);
    }
  }
  const qs = search.toString();
  return qs ? `${page}?${qs}` : page;
}

export async function openStudioTab(params?: {
  projectId?: string;
  captureId?: string;
  captureIds?: string[];
  showcase?: boolean;
  sourceTabId?: number;
  mode?: string;
}): Promise<ActiveTabInfo> {
  const path = buildExtensionPagePath('studio.html', {
    projectId: params?.projectId,
    captureId: params?.captureId,
    captureIds:
      params?.captureIds && params.captureIds.length > 0 ? params.captureIds.join(',') : undefined,
    showcase: params?.showcase ? '1' : undefined,
    sourceTabId: params?.sourceTabId !== undefined ? String(params.sourceTabId) : undefined,
    mode: params?.mode,
  });
  return chromeTabsAdapter.openExtensionPage(path, false);
}

export async function openLibraryTab(params?: {
  tab?: 'assets' | 'projects' | 'favorites' | 'collections';
  query?: string;
  sourceTabId?: number;
}): Promise<ActiveTabInfo> {
  const path = buildExtensionPagePath('library.html', {
    tab: params?.tab,
    q: params?.query,
    sourceTabId: params?.sourceTabId !== undefined ? String(params.sourceTabId) : undefined,
  });
  return chromeTabsAdapter.openExtensionPage(path, true);
}

export async function openOptionsTab(section?: string): Promise<ActiveTabInfo> {
  const path = section ? `options.html#${encodeURIComponent(section)}` : 'options.html';
  return chromeTabsAdapter.openExtensionPage(path, true);
}
