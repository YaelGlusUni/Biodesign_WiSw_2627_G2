/* Shared namespace. `self` is the window on the page and the global scope in
 * the Web Worker, so every module can attach itself to FC in both places. */
self.FC = self.FC || {};

/* Build time stamp; build.py replaces the marker. */
self.FC.BUILD = self.FC.BUILD || '@BUILD@';
