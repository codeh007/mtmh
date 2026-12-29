After installation, open the normal DSH launch URL as the Host owner. While authentication is inactive, open **Settings → Access control** or `/auth/manage`; the first account becomes the administrator. Use a unique password with 12–128 characters. After setup, sign in at `/auth/login`.

![Account management with one administrator and one member](preview.png)

Administrators can add members and disable accounts from **Settings → Access control**. Re-enabling an account does not restore sessions; the user must sign in again. Password resets invalidate every session for the account.

Members currently have no per-session role and cannot create or use DSH sessions. They can browse model and provider catalogs, follow workspaces and list commands. They cannot access historical sessions or approve actions. Stock DSH restores native access on removal and keeps the account records. Embedded hosts may prevent removal of the only authentication provider.
