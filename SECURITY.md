# Security

DueMate handles trade-credit records. If you find a security issue, please
report it privately to the repository owner instead of opening a public
issue, and allow time for a fix before disclosure.

Current state, stated plainly: no external security assessment has been
performed yet. The internal audit record is in
[docs/archive/SECURITY-AUDIT.md](docs/archive/SECURITY-AUDIT.md) and the security/privacy
guide in [docs/guides/SECURITY-AND-PRIVACY.md](docs/guides/SECURITY-AND-PRIVACY.md).

Never commit secrets. Configuration comes from environment variables only
(see [.env.example](.env.example)); production refuses to boot without the
retailer-link and receipt signing secrets.
