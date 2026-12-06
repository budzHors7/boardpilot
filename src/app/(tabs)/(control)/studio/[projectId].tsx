import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import BoardPilotStudio from '../../../../../modules/boardpilot-studio';
import { BoardAction, BoardIconButton, Panel } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Spacing } from '@/constants/theme';
import { createThemedStyles } from '@/hooks/use-theme';
import { encodeProject, studioTargets } from '@/features/studio/project';
import type { StoredFile, StoredProject } from '@/features/studio/project-repository';
import { StudioCodeEditor } from '@/features/studio/studio-code-editor';
import { studioEnabled } from '@/features/studio/studio-enabled';
import { getStudioRepository } from '@/features/studio/studio-storage';
import { StudioField, studioError, useStudioStyles } from '@/features/studio/studio-ui';
import { useBoardLayout } from '@/hooks/use-board-layout';
import { useBoardSession } from '@/hooks/use-board-session';

type Form = { action: 'project' | 'add' | 'file'; value: string };
type Repository = Awaited<ReturnType<typeof getStudioRepository>>;

export default function ProjectRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  if (!studioEnabled || !projectId || !/^[a-f0-9]{32}$/.test(projectId)) return <Redirect href="/" />;
  return <ProjectLoader key={projectId} id={projectId} />;
}

function ProjectLoader({ id }: { id: string }) {
  const studioStyles = useStudioStyles();
  const [loaded, setLoaded] = useState<{ db: Repository; project: StoredProject }>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void getStudioRepository().then(async (db) => {
      const project = await db.get(id);
      if (!project) throw new Error('This project could not be found.');
      if (active) setLoaded({ db, project });
    }).catch((reason: unknown) => { if (active) setError(studioError(reason)); });
    return () => { active = false; };
  }, [id]);
  return loaded ? <ProjectEditor db={loaded.db} initial={loaded.project} />
    : <View style={studioStyles.page}>
        <AppText themeColor={error ? 'pending' : 'textSecondary'}>{error || 'Opening project…'}</AppText>
      </View>;
}

function ProjectEditor({ db, initial }: { db: Repository; initial: StoredProject }) {
  const studioStyles = useStudioStyles();
  const styles = useStyles();
  const { studioSidebar } = useBoardLayout();
  const { height } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const { state, runMicroPythonScript } = useBoardSession();
  const entry = initial.files.find(({ path }) => path === initial.entry) ?? initial.files[0];
  const [project, setProject] = useState(initial);
  const [selected, setSelected] = useState(entry.id);
  const [tabs, setTabs] = useState([entry.id]);
  const [menu, setMenu] = useState<'files' | 'project'>();
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const filesVisible = menu === 'files' || (studioSidebar && !sidebarHidden && menu !== 'project');
  const menuHeight = Math.min(240, Math.floor(height * 0.35));
  const [form, setForm] = useState<Form>();
  const [search, setSearch] = useState(0);
  const [status, setStatus] = useState('Saved on this device');
  const [error, setError] = useState('');
  const actionBusy = useRef(false);
  const failed = useRef(new Map<string, string>());
  const pending = useRef(0);
  const file = project.files.find(({ id }) => id === selected) ?? project.files[0];
  const pythonFile = project.kind === 'micropython' && /\.py$/i.test(file.path);
  const runInProgress = state.status === 'monitoring' && (state.script?.phase === 'sending' || state.script?.phase === 'running');

  function selectFile(id: string) {
    setSelected(id);
    setTabs((items) => items.includes(id) ? items : [...items, id]);
    setMenu(undefined);
  }

  function save(id: string, source: string) {
    if (!project.files.some((item) => item.id === id)) return;
    setStatus('Saving…');
    pending.current++;
    void db.save(project.id, id, source).then(() => {
      if (failed.current.delete(id) && failed.current.size === 0) setError('');
    }).catch((reason: unknown) => {
      failed.current.set(id, source);
      setError(studioError(reason));
    }).finally(() => {
      pending.current--;
      if (pending.current === 0) setStatus(failed.current.size ? 'Changes need attention' : 'Saved on this device');
    });
  }

  async function perform(action: () => Promise<void>) {
    if (actionBusy.current) return;
    actionBusy.current = true;
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(studioError(reason));
    } finally {
      actionBusy.current = false;
    }
  }

  async function reload() {
    const fresh = await db.get(project.id);
    if (!fresh) throw new Error('This project could not be found.');
    setProject(fresh);
    return fresh;
  }

  function submitForm() {
    if (!form) return;
    void perform(async () => {
      if (form.action === 'project') await db.rename(project.id, form.value);
      else if (form.action === 'add') await db.addFile(project.id, form.value);
      else await db.renameFile(project.id, file, form.value);
      const fresh = await reload();
      const added = form.action === 'add' && fresh.files.find(({ path }) => path === form.value);
      if (added) selectFile(added.id);
      setForm(undefined);
    });
  }

  function removeFile() {
    Alert.alert('Delete file?', file.path, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void perform(async () => {
        await db.removeFile(project.id, file.id);
        failed.current.delete(file.id);
        const fresh = await reload();
        setTabs((items) => items.filter((id) => id !== file.id));
        selectFile((fresh.files.find(({ path }) => path === fresh.entry) ?? fresh.files[0]).id);
      }) },
    ]);
  }

  function removeProject() {
    Alert.alert('Delete project?', 'This removes all files in ' + project.name + '.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void perform(async () => {
        await db.remove(project.id);
        router.replace('/studio');
      }) },
    ]);
  }

  function exportProject() {
    const archive = BoardPilotStudio;
    if (!archive) return;
    void perform(async () => {
      const fresh = await db.get(project.id);
      if (!fresh) throw new Error('This project could not be found.');
      if (failed.current.size) throw new Error('Resolve the unsaved source changes before exporting.');
      const name = fresh.name.replace(/[^a-z0-9._ -]/gi, '-').replace(/^\.+/, '') || 'project';
      if (await archive.exportArchive(name + '.zip', encodeProject(fresh))) setStatus('Project ZIP saved');
    });
  }

  function runFile() {
    if (!pythonFile) return;
    void perform(async () => {
      if (state.status !== 'monitoring' || !(state.microPython || state.microPythonUsb)) {
        throw new Error('Connect a board running MicroPython in Devices.');
      }
      if (!state.replReady) throw new Error('Wait for the idle >>> prompt in Console.');
      const fresh = await db.get(project.id);
      const saved = fresh?.files.find(({ id }) => id === file.id);
      if (!saved) throw new Error('The selected Python file could not be opened.');
      if (failed.current.has(file.id)) throw new Error('Resolve the unsaved changes to this file before running it.');
      const reason = runMicroPythonScript(saved.path, saved.source, state.connection.sessionId);
      if (reason) throw new Error(reason);
      router.navigate({ pathname: '/console', params: { view: 'terminal' } });
    });
  }

  return (
    <View style={[studioStyles.screen, { paddingLeft: left, paddingRight: right }]}>
      <Stack.Screen options={{ title: project.name }} />
      <View style={styles.tools} accessibilityRole="toolbar">
        <BoardIconButton icon="folder" label="Files" expanded={filesVisible}
          onPress={() => {
            setSidebarHidden(filesVisible);
            setMenu(filesVisible ? undefined : 'files');
          }} />
        <BoardIconButton icon="search" label="Find" onPress={() => { setMenu(undefined); setSearch((value) => value + 1); }} />
        <BoardIconButton icon="project" label="Project" expanded={menu === 'project'}
          onPress={() => setMenu(menu === 'project' ? undefined : 'project')} />
        {pythonFile && <View style={styles.runTool}>
          <BoardIconButton icon="run" label="Run on board" disabled={runInProgress} onPress={runFile} />
        </View>}
      </View>
      <ScrollView horizontal style={styles.tabs} contentContainerStyle={styles.tabRow}
        keyboardShouldPersistTaps="handled" accessibilityLabel="Open files">
        {tabs.map((id) => {
          const tab = project.files.find((item) => item.id === id);
          return tab && <Pressable key={id} accessibilityRole="tab" accessibilityLabel={tab.path}
            accessibilityState={{ selected: id === file.id }} onPress={() => selectFile(id)}
            style={[styles.tab, id === file.id && styles.active]}>
            <TechnicalText variant="console">{tab.path.split('/').at(-1)}</TechnicalText>
          </Pressable>;
        })}
      </ScrollView>
      {menu === 'project' && <ScrollView style={[styles.menu, { maxHeight: menuHeight }]} contentContainerStyle={styles.menuContent}>
        <AppText variant="label">{studioTargets.find(({ value }) => value === project.target)?.label}</AppText>
        {project.kind === 'firmware' && <AppText variant="caption" themeColor="pending">
          Build unavailable on this device. This version needs an Android-compatible {project.framework === 'pico-sdk' ? 'Pico SDK' : 'ESP-IDF'} toolchain.
        </AppText>}
        <View style={studioStyles.actions}>
          <BoardAction label="Rename project" onPress={() => setForm({ action: 'project', value: project.name })} />
          {BoardPilotStudio && <BoardAction label="Export ZIP" onPress={exportProject} />}
          <BoardAction label="Delete project" onPress={removeProject} />
        </View>
      </ScrollView>}
      <View style={[styles.workspace, studioSidebar && styles.wideWorkspace]}>
        {filesVisible && <ScrollView style={[styles.menu, studioSidebar ? styles.sidebar : { maxHeight: menuHeight }]} contentContainerStyle={styles.menuContent}
          keyboardShouldPersistTaps="handled" accessibilityLabel="Project files">
          <FileTree files={project.files} active={file.id} onSelect={selectFile} />
          <View style={studioStyles.actions}>
            <BoardAction label="New file" onPress={() => setForm({ action: 'add', value: '' })} />
            <BoardAction label="Rename file" onPress={() => setForm({ action: 'file', value: file.path })} />
            {file.path !== project.entry && <BoardAction label="Delete file" onPress={removeFile} />}
          </View>
        </ScrollView>}
        <View style={styles.editorPane}>
          <StudioCodeEditor file={file} search={search} onEdit={save}
            onLimit={() => setError('This file has reached the editor size limit.')} />
        </View>
      </View>
      <View style={styles.status}>
        <AppText variant="caption" themeColor={error ? 'pending' : 'textSecondary'}
          accessibilityLiveRegion={error ? 'polite' : 'none'}>{error || status}</AppText>
      </View>
      <Modal visible={!!form} transparent animationType="fade" onRequestClose={() => { setError(''); setForm(undefined); }}>
        <View style={styles.backdrop}>
          {!!form && <Panel style={styles.form}>
            <StudioField autoFocus label={form.action === 'project' ? 'Project name' : 'File path'}
              autoCapitalize={form.action === 'project' ? 'sentences' : 'none'}
              value={form.value} onChangeText={(value) => setForm({ ...form, value })}
              maxLength={form.action === 'project' ? 80 : 160} onSubmitEditing={submitForm} />
            {!!error && <AppText variant="caption" themeColor="pending">{error}</AppText>}
            <View style={studioStyles.actions}>
              <BoardAction label="Save" onPress={submitForm} />
              <BoardAction label="Cancel" onPress={() => { setError(''); setForm(undefined); }} />
            </View>
          </Panel>}
        </View>
      </Modal>
    </View>
  );
}

function FileTree({ files, active, onSelect }: {
  files: StoredFile[]; active: string; onSelect: (id: string) => void;
}) {
  const styles = useStyles();
  const folders = new Set<string>();
  return files.flatMap(({ id, path }) => {
    const parts = path.split('/');
    const parents = parts.slice(0, -1).flatMap((name, index) => {
      const folder = parts.slice(0, index + 1).join('/');
      if (folders.has(folder)) return [];
      folders.add(folder);
      return <TechnicalText key={folder + '/'} themeColor="textSecondary"
        style={{ marginStart: index * Spacing.compact }}>{name}/</TechnicalText>;
    });
    return [...parents, <Pressable key={id} accessibilityRole="button" accessibilityLabel={path}
      accessibilityState={{ selected: id === active }} onPress={() => onSelect(id)}
      style={[styles.file, { paddingStart: (parts.length - 1) * Spacing.compact }]}>
      <TechnicalText themeColor={id === active ? 'accent' : 'text'}>{parts.at(-1)}</TechnicalText>
    </Pressable>];
  });
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, padding: Spacing.two },
  runTool: { marginStart: 'auto' },
  tabs: { flexGrow: 0, backgroundColor: colors.backgroundElement },
  tabRow: { alignItems: 'center' },
  tab: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Spacing.compact },
  active: { backgroundColor: colors.backgroundSelected },
  workspace: { flex: 1, minHeight: 0 },
  wideWorkspace: { flexDirection: 'row' },
  sidebar: { width: 240, flexGrow: 0, flexShrink: 0, borderEndWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  editorPane: { flex: 1, minWidth: 0, minHeight: 0 },
  menu: { flexGrow: 0, backgroundColor: colors.backgroundElement },
  menuContent: { gap: Spacing.two, padding: Spacing.compact },
  file: { minHeight: 44, justifyContent: 'center' },
  status: { paddingHorizontal: Spacing.compact, paddingVertical: Spacing.one },
  form: { width: '100%', maxWidth: 500, alignSelf: 'center' },
  backdrop: { flex: 1, justifyContent: 'center', padding: Spacing.three, backgroundColor: '#0009' },
}));
