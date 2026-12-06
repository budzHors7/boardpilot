import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import BoardPilotStudio from '../../../../../modules/boardpilot-studio';
import { BoardAction, Choices, Panel, Section } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { WideContentWidth } from '@/constants/responsive-layout';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { decodeProject, projectTemplate, studioTargets, type ProjectKind, type ProjectTarget } from '@/features/studio/project';
import { type StoredProject } from '@/features/studio/project-repository';
import { studioEnabled } from '@/features/studio/studio-enabled';
import { getStudioRepository } from '@/features/studio/studio-storage';
import { StudioField, studioError, useStudioStyles } from '@/features/studio/studio-ui';
import { useBoardLayout } from '@/hooks/use-board-layout';

const kinds = [
  { value: 'micropython', label: 'MicroPython' },
  { value: 'firmware', label: 'New firmware' },
] as const;

export default function StudioRoute() {
  return studioEnabled ? <StudioProjects /> : <Redirect href="/" />;
}

function StudioProjects() {
  const studioStyles = useStudioStyles();
  const { twoColumns } = useBoardLayout();
  const insets = useSafeAreaInsets();
  const archive = BoardPilotStudio;
  const [projects, setProjects] = useState<Omit<StoredProject, 'files'>[]>();
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<ProjectKind | ''>('');
  const [target, setTarget] = useState<ProjectTarget | ''>('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  useFocusEffect(useCallback(() => {
    let active = true;
    void getStudioRepository().then((db) => db.list()).then((rows) => {
      if (active) setProjects(rows);
    }).catch((reason: unknown) => { if (active) setError(studioError(reason)); });
    return () => { active = false; };
  }, []));

  function openProject(projectId: string) {
    router.push({ pathname: '/studio/[projectId]', params: { projectId } });
  }

  async function saveProject(create: () => Promise<string | undefined>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const id = await create();
      if (id) {
        setCreating(false);
        setKind('');
        setTarget('');
        setName('');
        openProject(id);
      }
    } catch (reason) {
      setError(studioError(reason));
    } finally {
      setBusy(false);
      working.current = false;
    }
  }

  return (
    <ScrollView style={studioStyles.screen} contentContainerStyle={[studioStyles.page, styles.content, {
      maxWidth: twoColumns && !creating ? WideContentWidth : MaxContentWidth,
      paddingLeft: insets.left + Spacing.three,
      paddingRight: insets.right + Spacing.three,
    }]}
      keyboardShouldPersistTaps="handled">
      {creating ? <Section title="New project">
        <Panel>
          <AppText>What do you want to create?</AppText>
          <Choices<ProjectKind | ''> label="Project type" options={kinds} value={kind} onChange={setKind} />
          {kind && <>
            <AppText themeColor="textSecondary">{kind === 'micropython'
              ? 'Write Python for a board running MicroPython.'
              : 'Start a C firmware project with Pico SDK or ESP-IDF. This Android build can edit and export the source.'}</AppText>
            <StudioField label="Project name" value={name} onChangeText={setName} maxLength={80} />
            <AppText variant="label">Target board</AppText>
            <Choices<ProjectTarget | ''> label="Target board" options={studioTargets} value={target} onChange={setTarget} />
            {target && <BoardAction label={busy ? 'Creating…' : 'Create project'} onPress={() => void saveProject(async () => {
              const db = await getStudioRepository();
              return db.create(projectTemplate(name, kind, target));
            })} />}
          </>}
          {!busy && <BoardAction label="Cancel" onPress={() => { setCreating(false); setError(''); }} />}
        </Panel>
      </Section> : <Section title="Projects">
        <View style={studioStyles.actions}>
          <BoardAction label="New project" onPress={() => { setCreating(true); setError(''); }} />
          {archive && <BoardAction label={busy ? 'Importing…' : 'Import ZIP'} onPress={() => void saveProject(async () => {
            const json = await archive.importArchive();
            if (json === null) return;
            return (await getStudioRepository()).create(decodeProject(json));
          })} />}
        </View>
        {!projects && !error && <AppText themeColor="textSecondary">Opening projects…</AppText>}
        {projects?.length === 0 && <AppText themeColor="textSecondary">No projects yet.</AppText>}
        {projects && projects.length > 0 && <View style={[styles.projects, twoColumns && styles.projectGrid]}>
          {projects.map((project) => (
            <Panel key={project.id} style={twoColumns && styles.project}>
              <AppText variant="cardTitle">{project.name}</AppText>
              <AppText themeColor="textSecondary">{project.kind === 'micropython' ? 'MicroPython' : 'Firmware'}{' · '}
                {studioTargets.find(({ value }) => value === project.target)?.label}</AppText>
              <BoardAction label={'Open ' + project.name} onPress={() => openProject(project.id)} />
            </Panel>
          ))}
        </View>}
      </Section>}
      {!!error && <AppText accessibilityLiveRegion="polite" themeColor="pending">{error}</AppText>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%' },
  projects: { gap: Spacing.compact },
  projectGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  project: { width: '48%' },
});
