import Icon from './Icon.jsx';

// The "Collections" buttons above the note list: all notes, favourites, and
// one per tag. Tags only narrow the main list, so they show as pressed only
// while that list is on screen.
export default function SidebarFilters({
  tags,
  view,
  onView,
  onToggleView,
  selectedTags,
  onToggleTag,
}) {
  const showingMainList = view === 'all';
  const showingEverything = showingMainList && !selectedTags.length;
  const showingFavorites = view === 'favorites';
  return (
    <section className="filters min-w-0" aria-label="Filter by tag">
      <div className="section-label">Collections</div>
      <div
        id="tag-filters"
        className="mx-4 mb-[18px] flex max-h-[110px] flex-wrap gap-1.5 overflow-y-auto mobile:mb-2 mobile:max-h-[53px]"
      >
        <div className="collection-primary">
          <button
            type="button"
            className={showingEverything ? 'active' : ''}
            aria-pressed={showingEverything}
            onClick={() => onView('all')}
          >
            <Icon name="list" />
            All notes
          </button>
          <button
            type="button"
            className={showingFavorites ? 'active' : ''}
            aria-pressed={showingFavorites}
            onClick={() => onToggleView('favorites')}
          >
            <Icon name="star" />
            Favourites
          </button>
        </div>
        {tags.length > 0 && (
          <div className="collection-tags" aria-label="Tags">
            {tags.map((tag) => {
              const selected = showingMainList && selectedTags.includes(tag.name);
              return (
                <button
                  type="button"
                  key={tag.name}
                  className={selected ? 'active' : ''}
                  aria-pressed={selected}
                  onClick={() => onToggleTag(tag.name)}
                >
                  #{tag.name}
                  <span className="tag-count" aria-label={`${tag.count} notes`}>
                    {tag.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
