#!/bin/bash
# A fresh copy of the working tree to test in, so files don't change under a running test. Prints its folder.
R=$(cd "$(dirname "$0")/../.." && pwd); T=$(mktemp -d "${TMPDIR:-/tmp}/nhlgm.XXXXXX")
cp -r "$R/docs" "$R/data" "$R/pipeline" "$R/tools" "$T/"; echo "$T"
