import Banner from './Banner.jsx';
import Icon from './Icon.jsx';

// The notices that can sit above a note's title. A trashed note never shows
// the archived notice; the conflict and offline notices can appear alongside either.
export default function NoteBanners({
  draft,
  conflict,
  offline,
  onRecover,
  onPurge,
  onUnarchive,
  onKeepMine,
  onReloadTheirs,
}) {
  return (
    <>
      {offline && (
        <Banner
          name="offline-banner"
          role="status"
          tone="danger"
          message="You're offline. Edits are kept in this window and save when you reconnect, so keep it open until then."
        />
      )}
      {draft.deletedAt && (
        <Banner
          name="trash-banner"
          role="status"
          tone="danger"
          message="This note is in the trash. It will be deleted for good after 7 days."
        >
          <button className="primary" type="button" onClick={onRecover}>
            Restore
          </button>
          <button className="danger" type="button" onClick={onPurge}>
            Delete forever
          </button>
        </Banner>
      )}
      {draft.archivedAt && !draft.deletedAt && (
        <Banner
          name="archived-banner"
          role="status"
          tone="accent"
          message="This note is archived. It stays out of the main list, but you can still edit it here."
        >
          <button type="button" onClick={onUnarchive}>
            <Icon name="archive-arrow-up" />
            Unarchive
          </button>
        </Banner>
      )}
      {conflict && (
        <Banner
          name="conflict-bar"
          role="alert"
          tone="accent"
          message="This note was changed in another tab or window."
        >
          <button type="button" className="primary" onClick={onKeepMine}>
            Keep mine
          </button>
          <button type="button" onClick={onReloadTheirs}>
            Reload theirs
          </button>
        </Banner>
      )}
    </>
  );
}
