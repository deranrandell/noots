import { useCallback, useEffect, useRef, useState } from 'react';
import { listNotes, listTags, listTitles } from '../api.js';
import { noteListParams } from '../lib/note-list.js';

const fetchTagsAndTitles = () => Promise.all([listTags(), listTitles()]);

// The sidebar's data: the filtered note list, plus every tag and title for
// the filters, tag input and wiki links. Nothing loads on its own until
// `enabled`, which is when the notes folder is known.
export function useNoteList({ enabled, onError }) {
  const [notes, setNotes] = useState([]);
  const [ready, setReady] = useState(false);
  const [tags, setTags] = useState([]);
  const [titles, setTitles] = useState([]);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all');
  const [selectedTags, setSelectedTags] = useState([]);
  // Typing in the search box starts overlapping requests; only the latest may update the list.
  const listSequence = useRef(0);

  const refreshList = useCallback(async () => {
    const sequence = ++listSequence.current;
    const items = await listNotes(noteListParams({ query, view, selectedTags }));
    if (sequence === listSequence.current) {
      setNotes(items);
      setReady(true);
    }
  }, [query, view, selectedTags]);

  const showTagsAndTitles = useCallback(([nextTags, nextTitles]) => {
    setTags(nextTags);
    setTitles(nextTitles);
  }, []);

  const refreshAll = useCallback(async () => {
    showTagsAndTitles(await fetchTagsAndTitles());
    await refreshList();
  }, [refreshList, showTagsAndTitles]);

  // Tags only filter the main list, so leaving it clears them.
  const switchView = (next, nextTags = []) => {
    setView(next);
    setSelectedTags(next === 'all' ? nextTags : []);
  };
  const resetFilters = () => {
    setQuery('');
    switchView('all');
  };
  const toggleTag = (tag) =>
    switchView(
      'all',
      selectedTags.includes(tag)
        ? selectedTags.filter((item) => item !== tag)
        : [...selectedTags, tag],
    );

  useEffect(() => {
    if (!enabled) return;
    refreshList().catch(onError);
  }, [refreshList, onError, enabled]);
  useEffect(() => {
    if (!enabled) return;
    fetchTagsAndTitles().then(showTagsAndTitles).catch(onError);
  }, [showTagsAndTitles, onError, enabled]);

  return {
    notes,
    ready,
    tags,
    titles,
    query,
    setQuery,
    view,
    selectedTags,
    refreshList,
    refreshAll,
    switchView,
    resetFilters,
    toggleTag,
  };
}
