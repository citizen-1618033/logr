# =============================================================================
# logr — PocketBase for Railway
#
# The upstream image ships the binary and nothing else: no collections, no
# API rules. The schema lives in this repository, in pb_migrations/, and
# PocketBase applies any migration it has not seen yet on start.
#
# The build context is the repository root, so the COPY below reaches
# pb_migrations/ even though this file sits in deploy/pocketbase/.
# =============================================================================

FROM ghcr.io/muchobien/pocketbase:0.40.4

# Collections + API rules, applied on the first boot of an empty database.
COPY pb_migrations /pb_migrations

# The image's entrypoint turns this into
# `pocketbase serve --http=0.0.0.0:8090 --dir=/pb_data ... --migrationsDir=/pb_migrations`.
CMD ["--migrationsDir=/pb_migrations"]
