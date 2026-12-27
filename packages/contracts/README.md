# packages/contracts

Pure v1 protocol primitives and structural validators. The caller supplies an
explicit kind-to-payload-validator registry; an unknown kind is rejected. A
registry must use closed schemas and must not perform authorization or side
effects. Command and event payload validation is deliberately unavailable
without a registered consumer schema. The package does not establish identity,
permission, storage, or transport authority.

The raw-text entry points check their UTF-8 byte budget before JSON parsing and
reject duplicate keys at every nesting level. They accept already-decoded text;
the transport must enforce frame and fragment limits and reject invalid UTF-8
before handing it to these functions. These checks are not a substitute for the
ADR 0200 WebSocket classifier or release fences. Numeric limits are defaults to
be measured. Viewport and server presence validators check only structural constraints; callers
must still enforce session, scope, authority, stream sequence and release fences.
Further recovery envelopes, canonical digests and canvas schemas remain to be
implemented before protocol adoption.
