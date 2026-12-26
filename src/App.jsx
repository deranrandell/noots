import { useCallback, useEffect, useRef, useState } from 'react';
import { createNote as createNoteRequest, getBacklinks, getNote, listNotes } from './api.js';
import { applyTextSize, getSetting, preferencesLoaded, setSetting } from './lib/preferences.js';
import { prepareTourNote } from './lib/tour.js';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts.js';
import { useNoteActions } from './hooks/useNoteActions.js';
import { useNoteList } from './hooks/useNoteList.js';
import { useNoteSession } from './hooks/useNoteSession.js';
import { useTheme } from './hooks/useTheme.js';
import { useToast } from './hooks/useToast.js';
import Editor from './components/Editor.jsx';
import EmptyState from './components/EmptyState.jsx';
import HistoryDialog from './components/HistoryDialog.jsx';
import Icon from './components/Icon.jsx';
import ProfileMenu from './components/ProfileMenu.jsx';
import SettingsDialog from './components/SettingsDialog.jsx';
import HelpDialog from './components/HelpDialog.jsx';
import Sidebar from './components/Sidebar.jsx';
import TasksDialog from './components/TasksDialog.jsx';
import Toast from './components/Toast.jsx';
import ConfirmDialog from './components/ConfirmDialog.jsx';
import Tour from './components/Tour.jsx';

export default function App({ onLogout, account }) {
  const [status, setStatus] = useState({ message: '', error: false });
  // The open dialog: '', 'history', 'tasks', 'settings' or 'help'.
  const [dialog, setDialog] = useState('');
  const [helpView, setHelpView] = useState('home');
  const [profileAnchor, setProfileAnchor] = useState(null);
  const [tourOpen, setTourOpen] = useState(false);
  const autoTourChecked = useRef(false);
  const previousMobileBrowse = useRef(false);
  const [focusMode, setFocusMode] = useState(false);
  const [mobileBrowseOpen, setMobileBrowseOpen] = useState(false);
  const [backlinks, setBacklinks] = useState([]);
  const searchRef = useRef(null);
  const previewRef = useRef(null);

  const { theme, themeSetting, systemDark, chooseTheme, toggleTheme } = useTheme();
  const { toast, notify, dismissToast } = useToast();

  // The question ConfirmDialog is showing, and the promise waiting for its answer.
  const [confirmRequest, setConfirmRequest] = useState(null);
  const confirmAnswer = useRef(null);
  const confirm = useCallback(
    (request) =>
      new Promise((resolve) => {
        confirmAnswer.current?.(false);
        confirmAnswer.current = resolve;
        setConfirmRequest(request);
      }),
    [],
  );
  // Closing the dialog answers again (its close event); only the first answer counts.
  const answerConfirm = (answer) => {
    const resolve = confirmAnswer.current;
    confirmAnswer.current = null;
    setConfirmRequest(null);
    resolve?.(answer);
  };

  const onError = useCallback(
    (error) => {
      setStatus({ message: error.message, error: true });
      notify(error.message, true);
    },
    [notify],
  );
  // Runs an action, clearing the status line when it succeeds and reporting the error when it fails.
  const runWithErrorHandling = useCallback(
    async (action) => {
      try {
        await action();
        setStatus({ message: '', error: false });
      } catch (error) {
        onError(error);
      }
    },
    [onError],
  );
  const exitFocusMode = useCallback(() => setFocusMode(false), []);

  const list = useNoteList({ enabled: true, onError });
  const {
    notes,
    ready: notesReady,
    tags,
    titles,
    query,
    view,
    selectedTags,
    refreshList,
    refreshAll,
  } = list;
  const session = useNoteSession({ onSaved: refreshAll, onError });
  const {
    note,
    draft,
    dirty,
    saving,
    conflict,
    failure,
    online,
    retry,
    edit,
    save,
    flush,
    keepMine,
    reloadTheirs,
    sync,
  } = session;
  const currentId = draft?.id || null;
  const {
    locked,
    loadNote,
    openNote,
    createNote,
    duplicate,
    wikiLink,
    toggleFlag,
    archive,
    unarchive,
    remove,
    recover,
    purge,
    emptyTrash,
    upload,
    copy,
    toggleLock,
  } = useNoteActions({
    session,
    list,
    notify,
    confirm,
    runWithErrorHandling,
    setStatus,
    exitFocusMode,
    previewRef,
  });
  // The per-note buttons in the sidebar list.
  const sidebarActions = { toggleFlag, duplicate, delete: remove, archive, unarchive };

  const closeDialog = () => setDialog('');
  const openSettings = () => setDialog('settings');
  const toggleProfile = (event) => {
    const anchor = event.currentTarget;
    setProfileAnchor((current) => (current === anchor ? null : anchor));
  };
  const closeProfile = (restoreFocus = false) => {
    if (restoreFocus) profileAnchor?.focus();
    setProfileAnchor(null);
  };
  const openHelp = () => {
    setHelpView('home');
    setDialog('help');
  };
  const openShortcutsHelp = () => {
    setHelpView('shortcuts');
    setDialog('help');
  };
  const startTour = () => {
    setSetting('noot-tour-seen', true);
    previousMobileBrowse.current = mobileBrowseOpen;
    setMobileBrowseOpen(false);
    setFocusMode(false);
    setDialog('');
    // Let the Help modal close before opening the tour dialog.
    requestAnimationFrame(() => setTourOpen(true));
  };
  const closeTour = () => {
    setTourOpen(false);
    setMobileBrowseOpen(previousMobileBrowse.current);
  };
  const showTourStep = (step) => setMobileBrowseOpen(step.section === 'Finding notes');
  const prepareTourEditor = async () => {
    await flush();
    const result = await prepareTourNote({
      current: draft,
      locked,
      sampleCreated: getSetting('noot-tour-sample-created', 'false') === 'true',
      list: () => listNotes(new URLSearchParams()),
      get: getNote,
      create: createNoteRequest,
      isLocked: (id) => getSetting(`noot-lock:${id}`) === '1',
    });
    loadNote(result.note);
    if (result.sample) setSetting('noot-tour-sample-created', true);
    if (result.created) {
      list.resetFilters();
      await refreshAll();
    }
    return result;
  };
  const openTasks = () => setDialog('tasks');
  const openHistory = () =>
    runWithErrorHandling(async () => {
      await flush();
      setDialog('history');
    });

  const toggleFocusMode = () => setFocusMode(!focusMode);
  const toggleMobileBrowse = () => setMobileBrowseOpen((open) => !open);
  const openNoteFromSidebar = (id) => {
    setMobileBrowseOpen(false);
    openNote(id);
  };
  const createNoteFromSidebar = () => {
    setMobileBrowseOpen(false);
    createNote();
  };
  const focusSearch = () => {
    setMobileBrowseOpen(true);
    requestAnimationFrame(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    });
  };
  // Open the next (step 1) or previous (step -1) note in the list, wrapping at the ends.
  const stepThroughNotes = (step) => {
    if (!notes.length) return;
    const index = notes.findIndex((item) => item.id === currentId);
    const next = notes[(index + step + notes.length) % notes.length];
    openNote(next.id);
  };
  // A dialog replaced the open note after restoring a version or importing a backup.
  const onDataChanged = async (next) => {
    loadNote(next);
    await refreshAll();
  };

  // The server-owned preference lets either client offer the tour once per account.
  // Wait for the note list so opening the walkthrough does not hide a loading error.
  useEffect(() => {
    if (!notesReady || autoTourChecked.current || dialog || tourOpen || !preferencesLoaded())
      return;
    autoTourChecked.current = true;
    if (getSetting('noot-tour-seen', 'false') === 'true') return;
    setSetting('noot-tour-seen', true);
    previousMobileBrowse.current = mobileBrowseOpen;
    setMobileBrowseOpen(false);
    setFocusMode(false);
    setTourOpen(true);
  }, [notesReady, dialog, tourOpen, mobileBrowseOpen]);

  // The account's saved text size; Settings previews others while it is open.
  useEffect(() => {
    applyTextSize();
  }, []);

  // Focus mode and locked notes restyle the whole page, so they are classes on <body>.
  useEffect(() => {
    document.body.classList.toggle('focus-mode', focusMode);
  }, [focusMode]);
  useEffect(() => {
    document.body.classList.toggle('locked-mode', locked && Boolean(currentId));
  }, [locked, currentId]);

  // `titles` is replaced by every refreshAll, so depending on it re-reads the
  // backlinks after any save, not only when another note is opened.
  useEffect(() => {
    if (!currentId || draft?.deletedAt) {
      setBacklinks([]);
      return;
    }
    let active = true;
    getBacklinks(currentId)
      .then((items) => {
        if (active) setBacklinks(items);
      })
      .catch(onError);
    return () => {
      active = false;
    };
  }, [currentId, draft?.deletedAt, titles, onError]);

  // Pick up changes made to the open note elsewhere when the user comes back to this tab.
  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'visible') sync().catch(onError);
    };
    const focus = () => sync().catch(onError);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', focus);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', focus);
    };
  }, [sync, onError]);

  useGlobalShortcuts({
    focusMode,
    onExitFocusMode: exitFocusMode,
    onStepNote: stepThroughNotes,
    onSave: () => runWithErrorHandling(flush),
    onNewNote: createNote,
    onSearch: focusSearch,
    onShortcutsHelp: openShortcutsHelp,
  });

  return (
    <>
      <Sidebar
        notes={notes}
        tags={tags}
        query={query}
        onQuery={list.setQuery}
        view={view}
        onView={list.switchView}
        selectedTags={selectedTags}
        onToggleTag={list.toggleTag}
        selectedId={currentId}
        onOpen={openNoteFromSidebar}
        actions={sidebarActions}
        onNew={createNoteFromSidebar}
        mobileBrowseOpen={mobileBrowseOpen}
        onToggleMobileBrowse={toggleMobileBrowse}
        onTasks={openTasks}
        onEmptyTrash={emptyTrash}
        searchRef={searchRef}
      />
      <main className="workspace flex min-h-0 min-w-0 flex-1 bg-noot-surface">
        {draft ? (
          <Editor
            draft={draft}
            note={note}
            dirty={dirty}
            saving={saving}
            conflict={conflict}
            failure={failure}
            online={online}
            onRetry={() => runWithErrorHandling(retry)}
            onEdit={edit}
            onSave={() => runWithErrorHandling(save)}
            onKeepMine={() => runWithErrorHandling(keepMine)}
            onReloadTheirs={reloadTheirs}
            locked={locked}
            onLock={toggleLock}
            tags={tags}
            titles={titles}
            backlinks={backlinks}
            onOpenNote={openNote}
            onWikiLink={wikiLink}
            onUpload={upload}
            onToast={notify}
            onHistory={openHistory}
            onFavorite={() => toggleFlag(currentId, 'favorite')}
            onArchive={() => archive(currentId)}
            onUnarchive={() => unarchive(currentId)}
            onRecover={() => recover(currentId)}
            onPurge={purge}
            onPrint={() => window.print()}
            onCopy={copy}
            onFocus={toggleFocusMode}
            focusMode={focusMode}
            onTheme={toggleTheme}
            onSettings={openSettings}
            onProfile={toggleProfile}
            profileOpen={Boolean(profileAnchor)}
            onHelp={openHelp}
            theme={theme}
            status={status}
            previewRef={previewRef}
          />
        ) : (
          <EmptyState
            onCreate={createNote}
            onTheme={toggleTheme}
            onSettings={openSettings}
            onProfile={toggleProfile}
            profileOpen={Boolean(profileAnchor)}
            onHelp={openHelp}
            theme={theme}
          />
        )}
      </main>
      {focusMode && (
        <button
          type="button"
          className="focus-exit"
          title="Exit focus mode"
          onClick={exitFocusMode}
        >
          <Icon name="x" />
        </button>
      )}
      <HistoryDialog
        open={dialog === 'history'}
        noteId={currentId}
        onClose={closeDialog}
        onRestore={onDataChanged}
        onError={onError}
        onToast={notify}
      />
      <TasksDialog
        open={dialog === 'tasks'}
        currentId={currentId}
        draft={draft}
        onEdit={edit}
        onOpenNote={openNote}
        onRefresh={refreshList}
        onError={onError}
        onToast={notify}
        flush={flush}
        onClose={closeDialog}
      />
      <SettingsDialog
        open={dialog === 'settings'}
        onClose={closeDialog}
        theme={theme}
        themeSetting={themeSetting}
        systemDark={systemDark}
        onThemeSetting={chooseTheme}
        onDataChanged={onDataChanged}
        currentId={currentId}
        flush={flush}
        onError={onError}
        onToast={notify}
      />
      <ProfileMenu
        anchor={profileAnchor}
        onClose={closeProfile}
        onLogout={onLogout}
        account={account}
        flush={flush}
        onError={onError}
      />
      <HelpDialog
        open={dialog === 'help'}
        view={helpView}
        onViewChange={setHelpView}
        onTour={startTour}
        onClose={closeDialog}
      />
      <Tour
        open={tourOpen}
        sampleAlreadyCreated={getSetting('noot-tour-sample-created', 'false') === 'true'}
        onExit={closeTour}
        onPrepareEditor={prepareTourEditor}
        onStepChange={showTourStep}
      />
      <ConfirmDialog request={confirmRequest} onAnswer={answerConfirm} />
      <Toast toast={toast} onDismiss={dismissToast} />
    </>
  );
}
