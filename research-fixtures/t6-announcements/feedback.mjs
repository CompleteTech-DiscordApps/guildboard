const titleCase = (value) => value[0].toUpperCase() + value.slice(1);

function presenterLabel(presentation) {
  if (!presentation.active) return 'No active presentation';
  if (!presentation.connected) return 'Presenter reconnecting';
  return presentation.presenterName ? `${presentation.presenterName} is presenting` : 'Presentation active';
}

function semanticChange(current, previous) {
  if (previous && previous.readable && !current.readable) {
    return 'Presentation details are unavailable.';
  }
  if (!current.readable) return null;

  const now = current.presentation;
  const before = previous?.readable ? previous.presentation : null;
  if (!previous) {
    return now.active ? `Presentation is active. ${presenterLabel(now)}.` : null;
  }
  if (!previous.readable) {
    return now.active ? `Presentation is active. ${presenterLabel(now)}.` : null;
  }
  if (before.active !== now.active) {
    return now.active ? `Presentation started. ${presenterLabel(now)}.` : 'Presentation ended.';
  }
  if (now.active && before.presenterId !== now.presenterId) {
    return `Presenter changed. ${presenterLabel(now)}.`;
  }
  if (now.active && before.connected !== now.connected) {
    return now.connected ? 'Presenter reconnected.' : 'Presenter disconnected. Reconnecting.';
  }
  if (previous.following !== current.following) {
    return current.following
      ? 'You are following the presenter.'
      : 'You are no longer following the presenter.';
  }
  if (previous.connected !== current.connected) {
    return current.connected ? 'Connection restored.' : 'Connection lost.';
  }
  if (previous.mode !== current.mode) return `Board mode changed to ${current.mode}.`;
  return null;
}

/**
 * Build accessible control state from trusted, already-authorized display facts.
 * Optional viewport and cursor properties are deliberately ignored.
 */
export function projectFeedback(facts, previous = null) {
  const readable = facts.readable;
  const presentation = facts.presentation;
  const presentationState = readable ? presenterLabel(presentation) : 'Unavailable';
  const followingState = !readable
    ? 'Unavailable'
    : facts.following && presentation.active
      ? `Following ${presentation.presenterName || 'presenter'}`
      : 'Not following';

  return {
    controls: [
      { name: 'Board mode', state: readable ? titleCase(facts.mode) : 'Unavailable' },
      { name: 'Presentation', state: presentationState },
      {
        name: 'Follow presenter',
        state: followingState,
        action: readable && presentation.active
          ? facts.following ? 'Unfollow presenter' : 'Follow presenter'
          : readable ? 'Unavailable' : 'Unavailable',
      },
      { name: 'Motion', state: facts.reducedMotion ? 'Reduced motion' : 'Standard motion' },
      { name: 'Connection', state: facts.connected ? 'Connected' : 'Disconnected' },
    ],
    reducedMotion: facts.reducedMotion,
    announcement: semanticChange(facts, previous),
  };
}
