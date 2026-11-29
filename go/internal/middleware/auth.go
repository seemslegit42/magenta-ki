package middleware

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"go-appwrite/main/internal/appwrite"
)

type contextKey string

const userContextKey contextKey = "auth_user"

// Role hierarchy: owner (4) > admin (3) > member (2) > viewer (1)
type TeamRole string

const (
	RoleViewer TeamRole = "viewer"
	RoleMember TeamRole = "member"
	RoleAdmin  TeamRole = "admin"
	RoleOwner  TeamRole = "owner"
)

var roleRank = map[TeamRole]int{
	RoleViewer: 1,
	RoleMember: 2,
	RoleAdmin:  3,
	RoleOwner:  4,
}

type User struct {
	ID        string
	Email     string
	Name      string
	Labels    []string
	TeamRoles map[string][]string // teamID -> []role
}

// TeamIDs returns confirmed team membership IDs for ownership checks.
func (u *User) TeamIDs() []string {
	if u == nil || len(u.TeamRoles) == 0 {
		return nil
	}
	ids := make([]string, 0, len(u.TeamRoles))
	for teamID := range u.TeamRoles {
		ids = append(ids, teamID)
	}
	return ids
}

// HasTeam checks confirmed membership in a specific team (no cross-team admin bypass).
func (u *User) HasTeam(teamID string) bool {
	if u == nil || teamID == "" {
		return false
	}
	_, ok := u.TeamRoles[teamID]
	return ok
}

// HasTeamRole enforces owner > admin > member > viewer within the target team.
func (u *User) HasTeamRole(teamID string, minRole TeamRole) bool {
	if u == nil || teamID == "" {
		return false
	}
	required, ok := roleRank[minRole]
	if !ok {
		return false
	}
	roles, member := u.TeamRoles[teamID]
	if !member {
		return false
	}
	for _, r := range roles {
		if rank, exists := roleRank[TeamRole(strings.ToLower(r))]; exists && rank >= required {
			return true
		}
	}
	return false
}

// spoofableHeaders are stripped immediately on ingress so neither Hono nor external
// callers can inject identity claims via headers.
var spoofableHeaders = []string{
	"X-User-Id",
	"X-User-Email",
	"X-User-Roles",
	"X-User-Teams",
	"X-Forwarded-User",
	"X-Appwrite-User-Id",
	"X-Appwrite-Key",
}

func stripSpoofableHeaders(r *http.Request) {
	for _, h := range spoofableHeaders {
		r.Header.Del(h)
	}
}

func extractBearerToken(r *http.Request) string {
	auth := r.Header.Get("Authorization")
	if len(auth) < 8 || !strings.EqualFold(auth[:7], "Bearer ") {
		return ""
	}
	token := strings.TrimSpace(auth[7:])
	// Reject obviously malformed tokens before hitting cache/Appwrite
	if len(token) < 20 || len(token) > 4096 || strings.Count(token, ".") != 2 {
		return ""
	}
	return token
}

var defaultCache = NewTokenCache(defaultTokenTTL)

func authenticateRequest(r *http.Request) (*User, error) {
	stripSpoofableHeaders(r)

	jwt := extractBearerToken(r)
	if jwt == "" {
		return nil, http.ErrNoCookie
	}

	return defaultCache.GetOrVerify(jwt, func(rawJWT string) (*User, error) {
		id, err := appwrite.VerifyJWTAndMemberships(rawJWT)
		if err != nil {
			return nil, err
		}
		return &User{
			ID:        id.UserID,
			Email:     id.Email,
			Name:      id.Name,
			Labels:    id.Labels,
			TeamRoles: id.TeamRoles,
		}, nil
	})
}

// RequireAuth is the stdlib net/http middleware for cmd/server/main.go.
func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, err := authenticateRequest(r)
		if err != nil {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		ctx := context.WithValue(r.Context(), userContextKey, user)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// RequireTeamRole enforces minimum team RBAC (e.g. X-Team-Id header or ?teamId= query).
func RequireTeamRole(minRole TeamRole) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			user := GetUser(r.Context())
			if user == nil {
				http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
				return
			}

			teamID := strings.TrimSpace(r.Header.Get("X-Team-Id"))
			if teamID == "" {
				teamID = strings.TrimSpace(r.URL.Query().Get("teamId"))
			}
			if !user.HasTeamRole(teamID, minRole) {
				http.Error(w, `{"error":"forbidden: insufficient team role"}`, http.StatusForbidden)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

func GetUser(ctx context.Context) *User {
	u, _ := ctx.Value(userContextKey).(*User)
	return u
}

// GinRequireAuth shares the exact same zero-trust verifier with go/app.go (Gin).
func GinRequireAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		user, err := authenticateRequest(c.Request)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}
		ctx := context.WithValue(c.Request.Context(), userContextKey, user)
		c.Request = c.Request.WithContext(ctx)
		c.Set(string(userContextKey), user)
		c.Next()
	}
}

// GinRequireTeamRole is the Gin adapter for team RBAC.
func GinRequireTeamRole(minRole TeamRole) gin.HandlerFunc {
	return func(c *gin.Context) {
		user := GetUser(c.Request.Context())
		if user == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}

		teamID := strings.TrimSpace(c.GetHeader("X-Team-Id"))
		if teamID == "" {
			teamID = strings.TrimSpace(c.Query("teamId"))
		}
		if !user.HasTeamRole(teamID, minRole) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "forbidden: insufficient team role"})
			return
		}

		c.Next()
	}
}