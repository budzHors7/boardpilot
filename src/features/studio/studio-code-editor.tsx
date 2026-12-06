import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { AppText } from '@/components/ui/app-text';
import { Spacing } from '@/constants/theme';
import { createThemedStyles, useAppearance } from '@/hooks/use-theme';
import html from './editor-html.generated';
import { MAX_SOURCE_LENGTH } from './project';
import type { StoredFile } from './project-repository';

const editorSource = { html };

export function StudioCodeEditor({ file, search, onEdit, onLimit }: {
  file: StoredFile;
  search: number;
  onEdit: (id: string, source: string) => void;
  onLimit: () => void;
}) {
  const styles = useStyles();
  const { scheme } = useAppearance();
  const view = useRef<WebView<unknown>>(null);
  const previousSearch = useRef(search);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const { fontScale } = useWindowDimensions();

  useEffect(() => {
    if (ready) view.current?.postMessage(JSON.stringify({ type: 'appearance', scheme }));
  }, [ready, scheme]);

  useEffect(() => {
    if (ready) view.current?.postMessage(JSON.stringify({ type: 'open', ...file }));
  }, [file, ready]);

  useEffect(() => {
    if (previousSearch.current === search) return;
    previousSearch.current = search;
    if (ready) view.current?.postMessage('{"type":"find"}');
  }, [search, ready]);

  function onMessage({ nativeEvent: { data } }: WebViewMessageEvent) {
    if (data.length > 6 * MAX_SOURCE_LENGTH + 1024) return;
    try {
      const value = JSON.parse(data);
      if (value?.type === 'ready') {
        setReady(true);
      } else if (value?.type === 'limit') {
        onLimit();
      } else if (value?.type === 'edit' && typeof value.id === 'string' &&
          typeof value.source === 'string' && value.source.length <= MAX_SOURCE_LENGTH) {
        onEdit(value.id, value.source);
      }
    } catch {
      // Ignore messages with invalid JSON.
    }
  }

  return (
    <View style={styles.editor}>
      {error ? <AppText themeColor="pending">The editor closed. Reopen the project to continue.</AppText>
        : <WebView<unknown> ref={view} source={editorSource} onMessage={onMessage} originWhitelist={['*']}
          onShouldStartLoadWithRequest={({ url }) => url === 'about:blank' || url.startsWith('about:blank#')}
          onError={() => setError(true)} onRenderProcessGone={() => setError(true)}
          mixedContentMode="never" allowFileAccess={false}
          setSupportMultipleWindows={false} javaScriptCanOpenWindowsAutomatically={false}
          textZoom={Math.round(fontScale * 100)} style={styles.editor} />}
      {!ready && !error && <View pointerEvents="none" style={styles.loading}>
        <AppText variant="caption" themeColor="textSecondary">Opening editor…</AppText>
      </View>}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  editor: { flex: 1, minHeight: 0, backgroundColor: colors.terminal },
  loading: { position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', padding: Spacing.three },
}));
