# mtmh-connections-service

Use the read operations from `mtmh-connections/server` without installing a panel or providing access to the GitHub API.

For isolated reads, `mtmh-connections-service/server` is a self-contained ES module. Pass `connectionsList` up to 51 public records in descending creation time and ID order. Pass `connectionGet` one public record and the GitHub App slug, or `null` for the slug if no App is configured. The host authenticates the caller and selects only that owner's records. Never pass credentials to these functions.
