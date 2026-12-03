const FAVORITES_KEY = 'tcw:tf-favorites';

export function createGridControls() {
  const widgets = new Set();
  let favorites;

  function refreshPins(widget) {
    if (!widget.toolbar) return;
    const next = widget.intervals.pinnedTimeframes();
    if (next.join(',') !== widget.toolbar.tfFavorites.join(',')) {
      widget.toolbar.setTimeframeFavorites(next);
      widget.updateUI();
    }
  }

  function showSharedPins(event) {
    if (event.key !== FAVORITES_KEY || event.storageArea !== localStorage) return;
    favorites?.load();
    for (const widget of widgets) refreshPins(widget);
  }

  window.addEventListener('storage', showSharedPins);
  return {
    add(widget) {
      widgets.add(widget);
      favorites ??= widget.timeframeFavorites;
      widget.timeframeFavorites = favorites;
      refreshPins(widget);
      const toggle = widget.intervals.handleToggleTimeframeFavorite.bind(widget.intervals);
      widget.intervals.handleToggleTimeframeFavorite = timeframe => {
        toggle(timeframe);
        for (const other of widgets) if (other !== widget) refreshPins(other);
      };
      useGridToolbar(widget);
      return () => widgets.delete(widget);
    },
    attach(grid) {
      const layout = grid.setLayout.bind(grid);
      grid.setLayout = shape => {
        layout(shape);
        for (const widget of widgets) widget.toolbar?.fit();
      };
      const setSync = grid.setSync.bind(grid);
      grid.setSync = patch => {
        const enableTime = patch.time === true && !grid.getSync().time;
        setSync(patch);
        if (enableTime) alignTimeRange(grid);
      };
      const destroy = grid.destroy.bind(grid);
      grid.destroy = () => {
        window.removeEventListener('storage', showSharedPins);
        destroy();
      };
    },
  };
}

function alignTimeRange(grid) {
  const active = grid.getActiveWidget();
  const range = active.getChart().getVisibleTimeRange();
  if (!range || range.from >= range.to) return;
  grid.quietly(() => {
    for (const widget of grid.getWidgets()) {
      if (widget !== active) widget.getChart().setVisibleRange(range.from, range.to);
    }
  });
}

function useGridToolbar(widget) {
  const bar = widget.root.querySelector(':scope > .tcw-toolbar');
  const toolbar = widget.toolbar;
  const cells = bar?.closest('.tcw-grid-cells');
  if (!bar || !toolbar || !cells) return;
  const nativeRefit = toolbar.refit.bind(toolbar);
  toolbar.refit = () => {
    const split = cells.children.length > 1 && !cells.parentElement.hasAttribute('data-tcw-narrow')
      && document.fullscreenElement !== widget.root;
    if (!split) {
      bar.removeAttribute('data-mt5-grid-toolbar');
      nativeRefit();
      return;
    }
    // Keep one toolbar structure in the grid. The pinned strip can scroll
    // when short of space and secondary actions stay in the native more menu.
    bar.toggleAttribute('data-mt5-grid-toolbar', true);
    bar.classList.add('tcw-toolbar--collapsed', 'tcw-toolbar--icons');
    bar.dataset.tcwSqueeze = 'cut';
    for (const item of bar.querySelectorAll('.tcw-toolbar-overflow')) item.toggleAttribute('data-tcw-folded', true);
  };
}
