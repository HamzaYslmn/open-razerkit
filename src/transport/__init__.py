"""HID transport, picked by OS. Both backends expose: connected, control_paths, vendor_paths,
output_targets, set_feature, get_response, write_output, SUPPORTED."""

import sys

if sys.platform == 'win32':
    from .windows import (connected, control_paths, get_response, output_targets,
                          set_feature, vendor_paths, write_output)
elif sys.platform.startswith('linux'):
    from .linux import (connected, control_paths, get_response, output_targets,
                        set_feature, vendor_paths, write_output)
else:
    def connected():
        return {}

    def control_paths(pid):
        return []

    def vendor_paths(pid):
        return []

    def output_targets(pid):
        return []

    def set_feature(path, report):
        raise OSError(f"unsupported platform: {sys.platform} (Windows and Linux only)")

    def get_response(path, request):
        raise OSError(f"unsupported platform: {sys.platform} (Windows and Linux only)")

    def write_output(path, data):
        raise OSError(f"unsupported platform: {sys.platform} (Windows and Linux only)")


SUPPORTED = sys.platform == 'win32' or sys.platform.startswith('linux')

__all__ = ["connected", "control_paths", "vendor_paths", "output_targets",
           "set_feature", "get_response", "write_output", "SUPPORTED"]
