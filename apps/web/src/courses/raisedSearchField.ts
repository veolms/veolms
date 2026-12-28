/**
 * By day a course list's search field is raised like the sidebar's selected
 * menu item (its fill, its shadow, no outline), as the course cards are. It
 * belongs to a shared component, so it is styled from the list; it keeps its
 * accent outline while it is being typed in.
 */
export const raisedSearchField =
  "[:root[data-theme=light]:not([data-elevated-surfaces=false])_&_[data-expandable-search-field]:not(:focus-within)]:border-transparent [:root[data-theme=light]:not([data-elevated-surfaces=false])_&_[data-expandable-search-field]:not(:focus-within)]:bg-(image:--raised-surface-image) [:root[data-theme=light]:not([data-elevated-surfaces=false])_&_[data-expandable-search-field]:not(:focus-within)]:shadow-(--sidebar-menu-active-shadow)";
