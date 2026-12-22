#include <pebble.h>

int main(void) {
  Window *w = window_create();
  window_stack_push(w, true);

  // The default JS heap (32 KB in all) runs out when a busy station's
  // departures arrive ("memory full"). The watch has room for more: with
  // these sizes about 30 KB of app memory is still free. The firmware only
  // accepts custom slot/chunk sizes when stack is set too. To see usage, add
  // kModdableCreationFlagLogInstrumentation and watch `pebble logs`.
  ModdableCreationRecord cr = {
    .recordSize = sizeof(cr),
    .stack = 6144,   // bytes; the default
    .slot = 32768,   // objects (default ~18 KB)
    .chunk = 24576,  // strings and other variable-size data (default ~8 KB)
#ifdef PBL_DEBUG
    // Built with `pebble build --debug`: enable the xsbug JavaScript debugger.
    .flags = kModdableCreationFlagDebug,
#endif
  };
  moddable_createMachine(&cr);

  window_destroy(w);
}
