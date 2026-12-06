package dev.codereviewlens.api;

import dev.codereviewlens.ConnectionService;
import dev.codereviewlens.ReviewService;
import dev.codereviewlens.model.Model;
import dev.codereviewlens.model.Model.ApprovalRequest;
import dev.codereviewlens.model.Model.CertificateProbe;
import dev.codereviewlens.model.Model.InsecureRequest;
import dev.codereviewlens.model.Model.PemRequest;
import dev.codereviewlens.model.Model.TlsSettings;
import dev.codereviewlens.model.Model.TrustRequest;
import dev.codereviewlens.model.Model.Blame;
import dev.codereviewlens.model.Model.Comment;
import dev.codereviewlens.model.Model.Commits;
import dev.codereviewlens.model.Model.Connection;
import dev.codereviewlens.model.Model.NewConnection;
import dev.codereviewlens.model.Model.ConnectionRequest;
import dev.codereviewlens.model.Model.CookieRequest;
import dev.codereviewlens.model.Model.MarkRequest;
import dev.codereviewlens.model.Model.Me;
import dev.codereviewlens.model.Model.MergeOptions;
import dev.codereviewlens.model.Model.NewComment;
import dev.codereviewlens.model.Model.PrRef;
import dev.codereviewlens.model.Model.PrStatus;
import dev.codereviewlens.model.Model.PullRequestSummary;
import dev.codereviewlens.model.Model.ResolveRequest;
import dev.codereviewlens.model.Model.ReviewBundle;
import dev.codereviewlens.model.Model.ReviewState;
import dev.codereviewlens.model.Model.Settings;
import dev.codereviewlens.model.Model.User;
import dev.codereviewlens.model.Model.WholeFile;
import dev.codereviewlens.provider.ProviderException;
import dev.codereviewlens.store.DataStore;
import dev.codereviewlens.tls.CertificateProblem;
import dev.codereviewlens.tls.CertificateService;
import jakarta.inject.Inject;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.jboss.resteasy.reactive.server.ServerExceptionMapper;

import java.util.List;
import java.util.Map;

/**
 * REST API for the UI and for agents. All PR endpoints live under /api/prs/{provider}/{owner}/{repo}/{number}.
 * Blocking calls (GitHub, file system) run on worker threads, which RESTEasy Reactive picks for non-reactive
 * return types automatically.
 */
@Path("/api")
public class ReviewResource {

    @ConfigProperty(name = "quarkus.application.version")
    String version;

    @Inject
    ReviewService service;

    @Inject
    DataStore store;

    @Inject
    ConnectionService connectionService;

    @Inject
    CertificateService certificates;

    @GET
    @Path("/me")
    public Me me() {
        return new Me(service.accounts(), store.root().toString(), version);
    }

    /**
     * Replaces the session cookies of an SSO proxy in front of a provider (they expire regularly): kept in memory
     * until the next start, unless the cookie replaced was saved on the config page (then the new one is saved).
     * Never returned. A blank cookie removes them. Answers like /me.
     */
    @PUT
    @Path("/accounts/{provider}/cookie")
    public Me cookie(@PathParam("provider") String provider, CookieRequest request) {
        connectionService.setCookie(provider, request == null ? null : request.cookie());
        return me();
    }

    /** All connections (URL, token, cookie and where each comes from; no secrets), startup ones first. */
    @GET
    @Path("/connections")
    public List<Connection> connections() {
        return connectionService.connections();
    }

    /**
     * Changes a connection: used at once, saved in {@code <data>/connections.json} on top of the startup configuration.
     * Per field null keeps it, "" goes back to the startup configuration.
     */
    @PUT
    @Path("/connections/{provider}")
    public List<Connection> configure(@PathParam("provider") String provider, ConnectionRequest request) {
        return connectionService.configure(provider, request);
    }

    /**
     * An added connection is removed; for the one of the startup configuration, what the UI saved (and a cookie set
     * while running) is dropped: back to the startup configuration.
     */
    @DELETE
    @Path("/connections/{provider}")
    public List<Connection> resetConnection(@PathParam("provider") String provider) {
        return connectionService.remove(provider);
    }

    /** Adds a connection to another host (GitHub or GitLab), used at once and saved in connections.json. */
    @POST
    @Path("/connections")
    public List<Connection> addConnection(NewConnection request) {
        return connectionService.add(request);
    }

    /** Signs in with the values of a connection still to be added, without adding it. */
    @POST
    @Path("/connections/test")
    public User testNewConnection(NewConnection request) {
        return connectionService.testNew(request);
    }

    /** Signs in with the values of the request without using or saving them; errors like any other request. */
    @POST
    @Path("/connections/{provider}/test")
    public User testConnection(@PathParam("provider") String provider, ConnectionRequest request) {
        return connectionService.test(provider, request);
    }

    /**
     * Certificates trusted besides the default ones of the runtime (startup configuration and {@code <data>/certificates})
     * and hosts whose certificate is not checked.
     */
    @GET
    @Path("/tls")
    public TlsSettings tls() {
        return certificates.settings();
    }

    /** Trusts the certificates of a PEM text (e.g. the root certificate of a company CA): saved, used at once. */
    @POST
    @Path("/tls/certificates")
    public TlsSettings addCertificate(PemRequest request) {
        return certificates.add(request == null ? null : request.pem());
    }

    /** Removes a certificate saved in {@code <data>/certificates} (by its SHA-256 fingerprint). */
    @DELETE
    @Path("/tls/certificates/{fingerprint}")
    public TlsSettings removeCertificate(@PathParam("fingerprint") String fingerprint) {
        return certificates.remove(fingerprint);
    }

    /** Reads the certificate files again (e.g. after putting one into {@code <data>/certificates} by hand). */
    @POST
    @Path("/tls/reload")
    public TlsSettings reloadTls() {
        return certificates.reload();
    }

    /** The chain of certificates a host presents and whether the tool trusts it. host: host, host:port or URL. */
    @GET
    @Path("/tls/probe")
    public CertificateProbe probe(@QueryParam("host") String host, @QueryParam("port") Integer port) {
        return certificates.probe(host, port);
    }

    /** Trusts one certificate of the chain of a host (named by its fingerprint): saved, used at once. */
    @POST
    @Path("/tls/trust")
    public TlsSettings trust(TrustRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("host und fingerprint fehlen");
        }
        return certificates.trust(request.host(), request.port(), request.fingerprint());
    }

    /** Switches the certificate check for a host off ({"insecure":true}, insecure) or on again; saved in tls.json. */
    @PUT
    @Path("/tls/insecure")
    public TlsSettings insecure(InsecureRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("host fehlt");
        }
        return certificates.insecure(request.host(), request.port(), request.insecure());
    }

    /** Switched-off categories (global, <data>/settings.json): hidden in the UI, their places need no ok. */
    @GET
    @Path("/settings")
    public Settings settings() {
        return service.settings();
    }

    @PUT
    @Path("/settings")
    public Settings saveSettings(Settings settings) {
        return service.saveSettings(settings);
    }

    /** Resolves a PR/MR web URL (GitHub or GitLab) to {provider, owner, repo, number}. */
    @GET
    @Path("/resolve")
    public PrRef resolve(@QueryParam("url") String url) {
        return service.resolve(url == null ? "" : url);
    }

    /** filter: all (default) | authored | review-requested */
    @GET
    @Path("/prs")
    public List<PullRequestSummary> prs(@QueryParam("filter") String filter) {
        List<PullRequestSummary> all = service.openPullRequests();
        if (filter == null || filter.isBlank() || filter.equals("all")) {
            return all;
        }
        return all.stream().filter(p -> p.roles().contains(filter)).toList();
    }

    @GET
    @Path("/repos")
    public List<dev.codereviewlens.model.Model.RepositorySummary> repos(@QueryParam("q") String q) {
        return service.repositories(q == null ? "" : q);
    }

    @GET
    @Path("/repos/{provider}/{owner}/{repo}/prs")
    public List<PullRequestSummary> repoPrs(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                            @PathParam("repo") String repo) {
        return service.repositoryPullRequests(provider, owner, repo);
    }

    @GET
    @Path("/search")
    public List<PullRequestSummary> search(@QueryParam("q") String q) {
        return q == null || q.isBlank() ? List.of() : service.searchPullRequests(q);
    }

    /** PRs with local data (snapshot) - works offline. */
    @GET
    @Path("/local")
    public List<String> local() {
        return service.localReviews();
    }

    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}")
    public ReviewBundle bundle(@PathParam("provider") String provider, @PathParam("owner") String owner,
                               @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.bundle(new PrRef(provider, owner, repo, number));
    }

    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/reload")
    public ReviewBundle reload(@PathParam("provider") String provider, @PathParam("owner") String owner,
                               @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.reload(new PrRef(provider, owner, repo, number));
    }

    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/reanalyse")
    public ReviewBundle reanalyse(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                  @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.reanalyse(new PrRef(provider, owner, repo, number));
    }

    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/state")
    public ReviewState state(@PathParam("provider") String provider, @PathParam("owner") String owner,
                             @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.state(new PrRef(provider, owner, repo, number));
    }

    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/marks")
    public ReviewState mark(@PathParam("provider") String provider, @PathParam("owner") String owner,
                            @PathParam("repo") String repo, @PathParam("number") int number, MarkRequest request) {
        return service.mark(new PrRef(provider, owner, repo, number), request);
    }

    /** Commits of the PR (oldest first) and which commit made each changed line. */
    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/commits")
    public Commits commits(@PathParam("provider") String provider, @PathParam("owner") String owner,
                           @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.commits(new PrRef(provider, owner, repo, number));
    }

    /** A changed file as a whole at the PR head, deleted lines woven in. */
    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/file")
    public WholeFile wholeFile(@PathParam("provider") String provider, @PathParam("owner") String owner,
                               @PathParam("repo") String repo, @PathParam("number") int number, @QueryParam("path") String path) {
        if (path == null || path.isBlank()) {
            throw new IllegalArgumentException("path fehlt");
        }
        return service.wholeFile(new PrRef(provider, owner, repo, number), path);
    }

    /** git blame of a changed file at the PR head. */
    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/blame")
    public Blame blame(@PathParam("provider") String provider, @PathParam("owner") String owner,
                       @PathParam("repo") String repo, @PathParam("number") int number, @QueryParam("path") String path) {
        if (path == null || path.isBlank()) {
            throw new IllegalArgumentException("path fehlt");
        }
        return service.blame(new PrRef(provider, owner, repo, number), path);
    }

    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/comments")
    public List<Comment> comments(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                  @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.comments(new PrRef(provider, owner, repo, number));
    }

    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/comments")
    public Comment comment(@PathParam("provider") String provider, @PathParam("owner") String owner,
                           @PathParam("repo") String repo, @PathParam("number") int number, NewComment comment) {
        return service.postComment(new PrRef(provider, owner, repo, number), comment);
    }

    /** Comments written here and not yet published (drafts.json), oldest first. */
    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/drafts")
    public List<Model.Draft> drafts(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                    @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.drafts(new PrRef(provider, owner, repo, number));
    }

    /** Keeps a comment as a draft; answers with all drafts. */
    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/drafts")
    public List<Model.Draft> addDraft(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                      @PathParam("repo") String repo, @PathParam("number") int number, NewComment comment) {
        return service.addDraft(new PrRef(provider, owner, repo, number), comment);
    }

    /** Changes the text of a draft; answers with all drafts. */
    @PUT
    @Path("/prs/{provider}/{owner}/{repo}/{number}/drafts/{id}")
    public List<Model.Draft> updateDraft(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                         @PathParam("repo") String repo, @PathParam("number") int number,
                                         @PathParam("id") String id, Model.DraftText text) {
        return service.updateDraft(new PrRef(provider, owner, repo, number), id, text == null ? null : text.body());
    }

    @DELETE
    @Path("/prs/{provider}/{owner}/{repo}/{number}/drafts/{id}")
    public List<Model.Draft> deleteDraft(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                         @PathParam("repo") String repo, @PathParam("number") int number,
                                         @PathParam("id") String id) {
        return service.deleteDraft(new PrRef(provider, owner, repo, number), id);
    }

    /** Publishes all drafts on the code host; what failed stays a draft, with the reason in the answer. */
    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/drafts/publish")
    public Model.DraftsPublished publishDrafts(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                               @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.publishDrafts(new PrRef(provider, owner, repo, number));
    }

    /** Head and comments of the PR on the code host now: is what the UI shows still current? */
    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/freshness")
    public Model.Freshness freshness(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                     @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.freshness(new PrRef(provider, owner, repo, number));
    }

    /**
     * Resolves a thread of comments on the code host or opens it again; thread is {@code Comment.thread}. Answers
     * with all comments of the PR as they are now.
     */
    @PUT
    @Path("/prs/{provider}/{owner}/{repo}/{number}/threads/{thread}/resolved")
    public List<Comment> resolveThread(@PathParam("provider") String provider, @PathParam("owner") String owner,
                                       @PathParam("repo") String repo, @PathParam("number") int number,
                                       @PathParam("thread") String thread, ResolveRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("resolved fehlt");
        }
        return service.resolveThread(new PrRef(provider, owner, repo, number), thread, request.resolved());
    }

    /**
     * Where the PR stands on the code host (approvals, mergeable or why not), read live. 204 without content when
     * approving and merging is not supported for it (GitHub, a whole repository).
     */
    @GET
    @Path("/prs/{provider}/{owner}/{repo}/{number}/status")
    public PrStatus status(@PathParam("provider") String provider, @PathParam("owner") String owner,
                           @PathParam("repo") String repo, @PathParam("number") int number) {
        return service.status(new PrRef(provider, owner, repo, number)).orElse(null);
    }

    /** Approves the PR on the code host as the user ({"approved":true}) or revokes the approval; at once. */
    @PUT
    @Path("/prs/{provider}/{owner}/{repo}/{number}/approval")
    public PrStatus approve(@PathParam("provider") String provider, @PathParam("owner") String owner,
                            @PathParam("repo") String repo, @PathParam("number") int number, ApprovalRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("approved fehlt");
        }
        return service.approve(new PrRef(provider, owner, repo, number), request.approved());
    }

    /** Merges the PR on the code host; at once and not reversible. Body: {} or {"squash":…,"removeSourceBranch":…}. */
    @POST
    @Path("/prs/{provider}/{owner}/{repo}/{number}/merge")
    public PrStatus merge(@PathParam("provider") String provider, @PathParam("owner") String owner,
                          @PathParam("repo") String repo, @PathParam("number") int number, MergeOptions options) {
        return service.merge(new PrRef(provider, owner, repo, number), options);
    }

    @ServerExceptionMapper
    public Response providerError(ProviderException e) {
        if (e instanceof CertificateProblem c) {
            // the UI offers to look at the certificate of that host and trust it
            return Response.status(e.status()).entity(Map.of("message", e.getMessage(),
                    "certificate", Map.of("host", c.host(), "port", c.port()))).build();
        }
        return Response.status(e.status()).entity(Map.of("message", e.getMessage())).build();
    }

    @ServerExceptionMapper
    public Response badRequest(IllegalArgumentException e) {
        return Response.status(400).entity(Map.of("message", e.getMessage())).build();
    }
}
