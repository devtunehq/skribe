# Releasing Skribe to npm

A version bump on `main` starts [npm release](../.github/workflows/release.yml).
CI prepares the package. A maintainer approves the exact staged version with
two-factor authentication (2FA) before anyone can install it from npm.

## Connect npm once

GitHub Actions runs the release on GitHub-hosted runners. Depot continues
to test pull requests. The GitHub environment named `npm` must allow only
the `main` branch. Only the staging job has permission to request an OpenID
Connect (OIDC) identity. It receives the tested tarball without checking out
the source or running package scripts.

After the workflow is on `main`, set up the [trusted publisher](https://docs.npmjs.com/trusted-publishers/)
when the first release is ready. npm gives a new connection **two days** to
complete its first publish. Use a maintainer account with 2FA and npm 11.15+
on Node 22.14+ for staged publishing. The commands below use npm 11.21.3.

1. Sign in with `npm login` and check `npm trust list skribe-editor`.
2. If the matching stage-only connection is missing, run the following and confirm with 2FA.

   ```sh
   npm trust github skribe-editor --repo devtunehq/skribe --file release.yml --env npm --allow-stage-publish
   ```

   Alternatively, open [skribe-editor](https://www.npmjs.com/package/skribe-editor)
   and choose **Settings → Trusted Publisher → GitHub Actions**. Enter organization
   `devtunehq`, repository `skribe`, workflow filename `release.yml` and
   environment `npm`. Allow only `npm stage publish`. Leave direct publishing
   and dist-tag management disabled. No npm secret is needed in CI.
3. Verify the repository, filename, environment and permissions with
   `npm trust list skribe-editor`. Keep account 2FA enabled.

## Release a version

1. In a release branch run `npm version --no-git-tag-version patch` (or
   `minor`, `major` or an explicit version). Commit both package files and open
   a PR. The PR builds and smoke-tests the packed CLI without staging anything.
2. Merge the version change into `main`. The [release run](https://github.com/devtunehq/skribe/actions/workflows/release.yml)
   repeats the unit and browser suites, builds the editor and checks the CLI
   version and built assets inside the tarball. A dependency-only change
   with the same version skips staging. Stable releases use `latest` and
   prereleases use `next`.
3. In [npm](https://www.npmjs.com/) account settings open **Staged Packages**,
   check the version and source against the release run, then choose **Approve**
   and complete 2FA. Or use the [npm CLI](https://docs.npmjs.com/staged-publishing/)
   and replace `STAGE_ID` with the ID from the list.

   ```sh
   npm stage list skribe-editor
   npm stage view STAGE_ID
   npm stage approve STAGE_ID
   npm view skribe-editor dist-tags
   ```

If staging fails, check the npm connection and the workflow log, then rerun
the failed job from GitHub Actions. Check `npm stage list skribe-editor`
first because a pending version already reserves its number. To discard
an incorrect package, reject it in **Staged Packages** with 2FA. An approved
version cannot be overwritten. Ship a new version for any correction.
