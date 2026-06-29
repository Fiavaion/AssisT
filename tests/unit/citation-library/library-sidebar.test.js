/**
 * @jest-environment jsdom
 *
 * Tests for the full-page library collections + tags sidebar (pure DOM component).
 */

import { createLibrarySidebar } from '../../../src/pages/citation-library/library-sidebar.js';

function snapshot() {
  return {
    projects: [
      { id: 1, name: 'Essay' },
      { id: 2, name: 'Thesis' },
    ],
    citations: [
      { title: 'A', projectId: '1', tags: ['neuro', 'memory'] },
      { title: 'B', projectId: '1', tags: ['memory'] },
      { title: 'C', projectId: '2', tags: [] },
      { title: 'D', projectId: null, tags: ['ethics'] },
    ],
  };
}

describe('createLibrarySidebar', () => {
  it('renders collections with live counts (projectId compared as strings)', () => {
    const sb = createLibrarySidebar({});
    sb.update(snapshot());
    const items = [...sb.el.querySelectorAll('.assist-lib-sidebar__item')].map(b => b.textContent);
    expect(items).toEqual(['Essay (2)', 'Thesis (1)']);
  });

  it('renders a sorted, de-duplicated tag list', () => {
    const sb = createLibrarySidebar({});
    sb.update(snapshot());
    const tags = [...sb.el.querySelectorAll('.assist-lib-sidebar__tag')].map(b => b.textContent);
    expect(tags).toEqual(['ethics', 'memory', 'neuro']);
  });

  it('hides empty sections', () => {
    const sb = createLibrarySidebar({});
    sb.update({ projects: [], citations: [{ title: 'X', tags: [] }] });
    expect(sb.el.querySelector('.assist-lib-sidebar__list').hidden).toBe(true);
    expect(sb.el.querySelector('.assist-lib-sidebar__tags').hidden).toBe(true);
  });

  it('fires the callbacks on activation', () => {
    const onAll = jest.fn();
    const onProject = jest.fn();
    const onTag = jest.fn();
    const sb = createLibrarySidebar({ onAll, onProject, onTag });
    sb.update(snapshot());

    sb.el.querySelector('.assist-lib-sidebar__all').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true })
    );
    sb.el.querySelector('.assist-lib-sidebar__item').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true })
    );
    sb.el.querySelector('.assist-lib-sidebar__tag').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true })
    );

    expect(onAll).toHaveBeenCalled();
    expect(onProject).toHaveBeenCalledWith('1');
    expect(onTag).toHaveBeenCalledWith('ethics');
  });

  it('is a labelled navigation landmark', () => {
    const sb = createLibrarySidebar({});
    expect(sb.el.tagName).toBe('NAV');
    expect(sb.el.getAttribute('aria-label')).toMatch(/collections/i);
  });
});
