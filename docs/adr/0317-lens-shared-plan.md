# 0317. Lens answers on an owner's shared login

Accepted. Extends ADR 0059 for Lens questions.

An Orbi configured for a computer provider without an assigned account can answer through the requesting owner's first eligible named shared login of the same kind on the same computer. Apply the existing account order, workspace policy, machine capability, usage, audience and budget checks. Never replace an explicit assignment or use an API key for this route.

Resolve the destination again before dispatch. The opaque target includes the login so losing access or changing accounts invalidates a preview. A shared login inferred for a question does not authorize task delegation or computer control. Those operations require an explicit account binding. This decision does not change stored agent settings.
