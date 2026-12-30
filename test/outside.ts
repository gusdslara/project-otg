// The OTG marks the programs of the conversations it opens, and the hook of Claude Code ignores those. A test run from inside one of these
// conversations inherits the mark, and what it opens would be ignored too.
delete process.env.OTG_PROVIDER_MANAGED
