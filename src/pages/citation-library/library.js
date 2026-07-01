/**
 * Full-page citation library (Phase 2).
 *
 * A standalone extension-origin page (opened in its own tab) that hosts the whole citation library:
 * the tested M6 library view (search, style switcher, cards, AI affordances) plus a collections/tags
 * sidebar and a header with import / export / dedupe. It reads and writes through the same store +
 * RPC client as the in-page overlay, so every context shares the one canonical offscreen-owned DB.
 *
 * Ships behind the new-experience toggle: the popup/overlay only routes here when the user has opted
 * in (see citation-integration.openLibrary).
 */

import { createCitationStore } from '../../features/citations/citation-store.js';
import { createLibraryView } from '../../features/citations/ui/library-view.js';
import { showCitationWizard } from '../../features/citations/ui/citation-wizard-modal.js';
import { showSuccessToast, showErrorToast } from '../../features/citations/citation-toast.js';
import { formatReference } from '../../features/citations/citation-styles/index.js';
import { injectCitationStyles } from '../../features/citations/ui/citation-styles.js';
import { exportCitations, importCitations } from '../../features/citations/citation-export.js';
import { findDuplicateGroups, dedupeCitations } from '../../features/citations/citation-dedupe.js';
import { getAIMode } from '../../features/shared/ai-feature-client.js';
import { createCitationSentinel } from '../../features/citations/sentinel/claim-sentinel.js';
import { analyseCitation } from '../../features/citations/citation-ai-analyser.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import {
  resolveInstitutionBranding,
  onInstitutionKeyChanged,
} from '../../features/institution/institution-resolver.js';
import { deriveInstitutionPalette } from '../../features/institution/institution-theme.js';
import { createLibrarySidebar } from './library-sidebar.js';

/** Whether AI is switched on (gates the sentinel + analyser, exactly like the overlay). */
async function aiIsOn() {
  try {
    const mode = await getAIMode('citationAnalyzer');
    // On only when a mode is configured AND not off — an absent/unconfigured mode is OFF
    // (matches citation-integration.js so the two surfaces agree).
    return !!(mode && !mode.isOff);
  } catch {
    return false;
  }
}

/**
 * Render (or clear) the institution subtitle inside the brand block. Idempotent — safe to call again
 * when the key changes, so applying/clearing a key updates an open library live.
 * @param {HTMLElement} brandText
 * @param {{ name: string|null }|null} branding
 */
function renderBrandSub(brandText, branding) {
  if (!brandText) {
    return;
  }
  const existing = brandText.querySelector('.assist-lib-header__brandsub');
  const name = branding && branding.name;
  if (!name) {
    if (existing) {
      existing.remove();
    }
    return;
  }
  const sub = existing || document.createElement('p');
  sub.className = 'assist-lib-header__brandsub';
  sub.textContent = name;
  if (!existing) {
    brandText.appendChild(sub);
  }
}

/**
 * Render (or reset) the institution logo inside the brand mark. A verified https/raster logo
 * replaces the quotation-mark glyph; anything else (or a failed load) restores it. Idempotent.
 * The mark stays decorative (`aria-hidden` on the container) — the institution is named in the
 * adjacent subtitle text, so the image carries no information of its own.
 * @param {HTMLElement} logoEl - the `.assist-lib-header__logo` span
 * @param {{ logo: string|null }|null} branding
 */
function renderBrandLogo(logoEl, branding) {
  if (!logoEl) {
    return;
  }
  const url = branding && branding.logo;
  const existing = logoEl.querySelector('img');
  if (!url) {
    if (existing) {
      existing.remove();
      logoEl.textContent = '“';
    }
    return;
  }
  if (existing && existing.getAttribute('src') === url) {
    return;
  }
  logoEl.textContent = '';
  const img = document.createElement('img');
  img.className = 'assist-lib-header__brandlogo';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => renderBrandLogo(logoEl, null), { once: true });
  img.src = url;
  logoEl.appendChild(img);
}

/**
 * Paint (or reset) the institution accent onto the page's `:root` design tokens. The palette comes
 * from `deriveInstitutionPalette`, which guarantees WCAG AA on every surface the tokens are used
 * against — so a key can restyle the page but never make it unreadable. No accent → the inline
 * overrides are removed and the stylesheet defaults win again. Idempotent.
 * @param {{ accent: string|null, accentSecondary: string|null }|null} branding
 */
function applyInstitutionTheme(branding) {
  const rootStyle = document.documentElement.style;
  const palette = deriveInstitutionPalette(branding);
  if (!palette) {
    ['--accent', '--accent-2', '--accent-soft'].forEach(v => rootStyle.removeProperty(v));
    return;
  }
  rootStyle.setProperty('--accent', palette.accent);
  rootStyle.setProperty('--accent-2', palette.accentSecondary);
  rootStyle.setProperty('--accent-soft', palette.accentSoft);
}

/** Re-render every branded surface (subtitle, logo, accent tokens) for a resolved branding. */
function applyBranding(branding) {
  renderBrandSub(document.querySelector('.assist-lib-header__brandtext'), branding);
  renderBrandLogo(document.querySelector('.assist-lib-header__logo'), branding);
  applyInstitutionTheme(branding);
}

/** Build the header (brand + import / export / dedupe), wiring each action to the store.
 * @param {object} store
 * @param {{ name: string|null }} [branding] - resolved institution branding; a `name` renders the
 *   institution subtitle. Generic (unbranded) when absent, so the public build shows no institution.
 */
function buildHeader(store, branding) {
  const header = document.getElementById('assist-lib-header');
  header.classList.add('assist-cite-root');

  // Brand block (left): a quotation-mark logo mark, the product name, and the institution.
  // Not an <h1> — the page's single <h1> is the hero title, so this is a <p> pair.
  const brand = document.createElement('div');
  brand.className = 'assist-lib-header__brand';

  const logo = document.createElement('span');
  logo.className = 'assist-lib-header__logo';
  logo.setAttribute('aria-hidden', 'true');
  logo.textContent = '“';
  renderBrandLogo(logo, branding);
  brand.appendChild(logo);

  const brandText = document.createElement('div');
  brandText.className = 'assist-lib-header__brandtext';
  const brandTitle = document.createElement('p');
  brandTitle.className = 'assist-lib-header__brandtitle';
  brandTitle.textContent = 'Citation Library';
  brandText.appendChild(brandTitle);
  renderBrandSub(brandText, branding);
  brand.appendChild(brandText);
  header.appendChild(brand);

  const actions = document.createElement('div');
  actions.className = 'assist-lib-header__actions';
  header.appendChild(actions);

  // Import (hidden file input + a labelled button).
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.ris,.bib,.bibtex,.json,.csl';
  fileInput.className = 'assist-cite-sr-only';
  fileInput.id = 'assist-lib-import-input';
  fileInput.setAttribute('aria-label', 'Import citations from a .ris, .bib, .csl or .json file');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      return;
    }
    try {
      const n = await importCitations(file);
      await store.refresh();
      showSuccessToast(`Imported ${n} citation${n === 1 ? '' : 's'}`, 3000);
    } catch (err) {
      showErrorToast(`Import failed: ${err?.message || 'unknown error'}`, 4000);
    } finally {
      fileInput.value = '';
    }
  });
  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'assist-cite-btn';
  importBtn.textContent = 'Import…';
  attachAccessibleHandler(importBtn, 'Import citations', () => fileInput.click());
  actions.appendChild(importBtn);
  actions.appendChild(fileInput);

  // Export — a labelled format menu.
  const exportLabel = document.createElement('label');
  exportLabel.className = 'assist-lib-header__export';
  const exportText = document.createElement('span');
  exportText.textContent = 'Export as ';
  const exportSelect = document.createElement('select');
  exportSelect.className = 'assist-cite-btn';
  exportSelect.setAttribute('aria-label', 'Export all citations as');
  for (const [value, label] of [
    ['', 'Choose format…'],
    ['bibtex', 'BibTeX (.bib)'],
    ['ris', 'RIS (.ris)'],
    ['csl', 'CSL-JSON (.json)'],
    ['csv', 'CSV (.csv)'],
    ['json', 'AssisT JSON (.json)'],
  ]) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    exportSelect.appendChild(opt);
  }
  exportSelect.addEventListener('change', async () => {
    const format = exportSelect.value;
    if (!format) {
      return;
    }
    await exportCitations(format, store.getState().citations);
    exportSelect.value = '';
  });
  exportLabel.appendChild(exportText);
  exportLabel.appendChild(exportSelect);
  actions.appendChild(exportLabel);

  // Dedupe.
  const dedupeBtn = document.createElement('button');
  dedupeBtn.type = 'button';
  dedupeBtn.className = 'assist-cite-btn';
  dedupeBtn.textContent = 'Remove duplicates';
  attachAccessibleHandler(dedupeBtn, 'Remove duplicate citations', async () => {
    const all = store.getState().citations;
    const groups = findDuplicateGroups(all);
    if (groups.length === 0) {
      showSuccessToast('No duplicates found', 2500);
      return;
    }
    const { removed } = dedupeCitations(all);
    const ok = window.confirm(
      `Found ${removed.length} duplicate citation${removed.length === 1 ? '' : 's'} across ` +
        `${groups.length} group${groups.length === 1 ? '' : 's'}. Remove the duplicates, keeping ` +
        `the first of each?`
    );
    if (!ok) {
      return;
    }
    for (const c of removed) {
      if (c.id !== undefined && c.id !== null) {
        await store.remove(c.id);
      }
    }
    showSuccessToast(`Removed ${removed.length} duplicate${removed.length === 1 ? '' : 's'}`, 3000);
  });
  actions.appendChild(dedupeBtn);
}

async function main() {
  injectCitationStyles();

  const store = createCitationStore();
  await store.init();

  // Cosmetic institution branding (name/subtitle) from a verified key; generic when none.
  const branding = await resolveInstitutionBranding().catch(() => null);
  buildHeader(store, branding);
  applyInstitutionTheme(branding);

  // Re-resolve + re-render every branded surface live when a key is applied or cleared in another
  // context (popup paste/clear, or a managed policy change), so the UI resets without reopening.
  onInstitutionKeyChanged(async () => {
    const next = await resolveInstitutionBranding().catch(() => null);
    applyBranding(next);
  });

  // Hero subline — reflects the real library size, kept live as citations are added/removed.
  const subline = document.getElementById('assist-lib-hero-subline');
  const updateSubline = snap => {
    if (!subline) {
      return;
    }
    const n = (snap && snap.citations ? snap.citations : []).length;
    subline.textContent =
      n === 0
        ? 'Save a source to start building your library.'
        : `${n} reference${n === 1 ? '' : 's'}, formatted and ready to cite.`;
  };
  updateSubline(store.getState());
  store.subscribe(updateSubline);

  const aiAvailable = await aiIsOn();
  const view = createLibraryView({
    store,
    sentinel: aiAvailable ? createCitationSentinel() : undefined,
    analyser: aiAvailable ? { analyse: analyseCitation } : undefined,
    onNewCitation: async () => {
      const created = await showCitationWizard({});
      if (created) {
        await store.add(created);
      }
    },
    onEditCitation: async citation => {
      const edited = await showCitationWizard({ ...citation, _isEdit: true });
      if (edited) {
        await store.update(citation.id, edited);
      }
    },
    onInsertCitation: async citation => {
      // On a standalone page, "Insert" copies the formatted reference for pasting into a document.
      try {
        await navigator.clipboard.writeText(formatReference(citation, store.getState().style));
        showSuccessToast('Citation copied — paste it into your work', 2500);
      } catch {
        showErrorToast('Could not copy the citation', 3000);
      }
    },
  });

  const sidebar = createLibrarySidebar({
    onAll: () => {
      store.setActiveProject(null);
      store.setFilter('');
    },
    onProject: pid => store.setActiveProject(pid),
    onTag: tag => store.setFilter(tag),
  });
  store.subscribe(snap => sidebar.update(snap));
  sidebar.update(store.getState());

  document.getElementById('assist-lib-sidebar-host').appendChild(sidebar.el);
  const mainEl = document.getElementById('assist-lib-main');
  const loading = document.getElementById('assist-lib-loading');
  if (loading) {
    loading.remove();
  }
  mainEl.appendChild(view.el);
}

main().catch(err => {
  console.error('[citation-library] failed to start:', err);
  const mainEl = document.getElementById('assist-lib-main');
  if (mainEl) {
    mainEl.textContent = 'Sorry — the citation library could not load. Please reopen it.';
  }
});
