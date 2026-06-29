/**
 * Collections + tags sidebar for the full-page citation library.
 *
 * A navigation rail listing the student's collections (projects, with live counts) and tags. Selecting
 * a collection filters the list by project; selecting a tag drives the store's text filter (which now
 * also matches tags); "All citations" clears both. Pure DOM construction (textContent only) so it
 * carries no XSS surface, and every control is an accessible button. `update(snapshot)` re-renders
 * from a store snapshot ({ citations, projects }).
 */

import { attachAccessibleHandler } from '../../utils/event-handlers.js';

function makeButton(text, className, label, onActivate) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  attachAccessibleHandler(b, label, () => onActivate && onActivate());
  return b;
}

function makeHeading(text) {
  const h = document.createElement('h2');
  h.className = 'assist-lib-sidebar__heading';
  h.textContent = text;
  return h;
}

/**
 * @param {Object} opts
 * @param {() => void} [opts.onAll] - clear all filters (show every citation)
 * @param {(projectId: string) => void} [opts.onProject] - filter by a collection
 * @param {(tag: string) => void} [opts.onTag] - filter by a tag
 * @returns {{ el: HTMLElement, update: (snapshot: Object) => void }}
 */
export function createLibrarySidebar({ onAll, onProject, onTag } = {}) {
  const el = document.createElement('nav');
  el.className = 'assist-cite-root assist-lib-sidebar';
  el.setAttribute('aria-label', 'Collections and tags');

  el.appendChild(
    makeButton(
      'All citations',
      'assist-lib-sidebar__all',
      'Show all citations',
      () => onAll && onAll()
    )
  );

  const collHeading = makeHeading('Collections');
  const collList = document.createElement('ul');
  collList.className = 'assist-lib-sidebar__list';
  el.appendChild(collHeading);
  el.appendChild(collList);

  const tagHeading = makeHeading('Tags');
  const tagList = document.createElement('ul');
  tagList.className = 'assist-lib-sidebar__list assist-lib-sidebar__tags';
  el.appendChild(tagHeading);
  el.appendChild(tagList);

  function renderCollections(projects, citations) {
    collList.textContent = '';
    const has = projects.length > 0;
    collHeading.hidden = !has;
    collList.hidden = !has;
    for (const p of projects) {
      const pid = String(p.id);
      const count = citations.filter(c => String(c.projectId) === pid).length;
      const li = document.createElement('li');
      li.appendChild(
        makeButton(
          `${p.name} (${count})`,
          'assist-lib-sidebar__item',
          `Collection ${p.name}`,
          () => onProject && onProject(pid)
        )
      );
      collList.appendChild(li);
    }
  }

  function renderTags(citations) {
    const tags = [...new Set(citations.flatMap(c => c.tags || []))].sort();
    tagList.textContent = '';
    const has = tags.length > 0;
    tagHeading.hidden = !has;
    tagList.hidden = !has;
    for (const t of tags) {
      const li = document.createElement('li');
      li.appendChild(
        makeButton(
          t,
          'assist-cite-chip assist-lib-sidebar__tag',
          `Tag ${t}`,
          () => onTag && onTag(t)
        )
      );
      tagList.appendChild(li);
    }
  }

  /**
   * Re-render from a store snapshot.
   * @param {{ citations?: Array, projects?: Array }} snapshot
   */
  function update(snapshot) {
    const citations = (snapshot && snapshot.citations) || [];
    const projects = (snapshot && snapshot.projects) || [];
    renderCollections(projects, citations);
    renderTags(citations);
  }

  return { el, update };
}

export default { createLibrarySidebar };
