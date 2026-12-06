package dev.codereviewlens.provider;

import dev.codereviewlens.model.Model;
import dev.codereviewlens.model.Model.Comment;
import dev.codereviewlens.model.Model.NewComment;
import dev.codereviewlens.model.Model.PrRef;
import dev.codereviewlens.model.Model.PullRequestSummary;
import dev.codereviewlens.model.Model.Snapshot;
import dev.codereviewlens.model.Model.User;

import java.util.List;
import java.util.Optional;
import java.util.function.IntConsumer;

/**
 * A code host (GitHub, GitLab; later Bitbucket, Azure DevOps). Everything above this interface is
 * provider-agnostic. "Pull request" is used for GitLab merge requests as well.
 */
public interface ReviewProvider {

    /** Short id used in URLs and in the data directory, e.g. "github". */
    String id();

    /** Display name, e.g. "GitLab". */
    String label();

    /** Base URL of the web UI, e.g. https://gitlab.com. */
    String host();

    /** True when credentials are configured, i.e. the user and their open PRs can be listed. */
    boolean hasCredentials();

    User currentUser();

    /**
     * The session cookies of an SSO proxy in front of the host, sent with every request: empty when this host takes
     * none, else whether a cookie is set.
     */
    default Optional<Boolean> cookieSet() {
        return Optional.empty();
    }

    /**
     * Replaces those cookies while running: kept in memory until the next start, unless the cookie being replaced was
     * saved on the config page (then the new one is saved instead). Blank removes them (a saved one for good).
     */
    default void setCookie(String cookie) {
        throw new ProviderException(400, label() + " nimmt kein Cookie entgegen");
    }

    /**
     * The connection as the config page shows it (URL, whether token and cookie are set and where they come from);
     * empty when this host cannot be configured there. account: its state, passed through.
     */
    default Optional<Model.Connection> connection(Model.Account account) {
        return Optional.empty();
    }

    /** The values saved on the config page, for connections.json ({@link Model.SavedConnection#NONE}: none). */
    default Model.SavedConnection savedConnection() {
        return Model.SavedConnection.NONE;
    }

    /** Uses values read from connections.json on top of the startup configuration (at start). */
    default void loadConnection(Model.SavedConnection saved) {
    }

    /** Changes the connection from the config page (see {@link Model.ConnectionRequest}); takes effect at once. */
    default void configure(Model.ConnectionRequest request) {
        throw new ProviderException(400, label() + " lässt sich hier nicht konfigurieren");
    }

    /** Drops the values of the config page and the cookie set while running: back to the startup configuration. */
    default void resetConnection() {
        throw new ProviderException(400, label() + " lässt sich hier nicht konfigurieren");
    }

    /** Signs in with the values of the request (on top of the current ones) without using them: the user, or why not. */
    default User testConnection(Model.ConnectionRequest request) {
        throw new ProviderException(400, label() + " lässt sich hier nicht konfigurieren");
    }

    /** Open PRs authored by the user, waiting for the user's review, or (role "involved") otherwise involving the user. */
    List<PullRequestSummary> openPullRequests();

    /** Repositories the user can see, most recently active first, at most ~50; blank query = no filter. */
    List<Model.RepositorySummary> repositories(String query);

    /** Open PRs of one repository, newest update first; roles are "authored"/"review-requested" or empty. */
    List<PullRequestSummary> repositoryPullRequests(String owner, String repo);

    /** Free-text search over open PRs (provider-specific qualifiers allowed). */
    List<PullRequestSummary> searchPullRequests(String query);

    /**
     * Recognises a PR web URL of this host, or a repository URL (number 0 = the whole repository). May refuse a URL
     * that clearly belongs to this kind of host but not to the configured one, with a message that says why.
     */
    Optional<PrRef> parseUrl(String url);

    /** Default branch and its head commit. */
    Model.Repository repository(PrRef ref);

    /** The repository at a commit as a .tar.gz archive (one request instead of one per file). */
    byte[] archive(PrRef ref, String sha);

    /** The newest commits reachable from sha (newest first), at most max. */
    List<Model.Commit> branchCommits(PrRef ref, String sha, int max);

    /** Fetches PR metadata and the full diff. */
    Snapshot fetchSnapshot(PrRef ref);

    /** All directories of the repository at a commit (for architecture detection); may be truncated. */
    Model.RepoStructure directories(PrRef ref, String sha);

    /** Content of a file at a commit, empty if missing/binary/too large. */
    Optional<String> fileContent(PrRef ref, String path, String sha);

    /** Commits of the PR (any order; each with its parents). Additions/deletions/files may be empty. */
    List<Model.Commit> commits(PrRef ref);

    /** The files a commit changed compared with its first parent, with parsed hunks. */
    List<Model.DiffFile> commitDiff(PrRef ref, String sha);

    /** git blame of a file at a commit: who last changed which lines. */
    Model.Blame blame(PrRef ref, String path, String sha);

    List<Comment> comments(PrRef ref);

    /** Posts immediately (no pending review). The snapshot provides commit SHAs and old file paths. */
    Comment postComment(PrRef ref, Snapshot snapshot, NewComment comment);

    /**
     * Publishes drafts, in their order; posted is told the index of each one that is on the host now. Stops at the
     * first failure (the exception says why). Default: one comment after the other; a host may bundle them (GitHub:
     * one review), as long as it reports each one it posted.
     */
    default void publish(PrRef ref, Snapshot snapshot, List<NewComment> comments, IntConsumer posted) {
        for (int i = 0; i < comments.size(); i++) {
            postComment(ref, snapshot, comments.get(i));
            posted.accept(i);
        }
    }

    /** The head commit of the PR on the host now (cheap, for "is what I see still current?"); empty if unknown. */
    default Optional<String> headSha(PrRef ref) {
        return Optional.empty();
    }

    /**
     * Resolves a thread of comments or opens it again ({@link Comment#thread()}, only where
     * {@link Comment#resolved()} is not null). Hosts without resolvable threads refuse.
     */
    default void resolveThread(PrRef ref, String thread, boolean resolved) {
        throw new ProviderException(400, label() + " kann hier keine Threads auflösen");
    }

    /** Approvals and mergeability, read live; empty when approving and merging this host's PRs is not supported. */
    default Optional<Model.PrStatus> status(PrRef ref) {
        return Optional.empty();
    }

    /**
     * Approves the PR as the user, or revokes the approval. sha: the head that was reviewed - the host refuses when
     * the PR has moved on.
     */
    default void approve(PrRef ref, String sha, boolean approved) {
        throw new ProviderException(400, label() + " kann hier nicht genehmigen");
    }

    /** Merges the PR now. sha: the head that was reviewed - the host refuses when the PR has moved on. */
    default void merge(PrRef ref, String sha, Model.MergeOptions options) {
        throw new ProviderException(400, label() + " kann hier nicht mergen");
    }
}
