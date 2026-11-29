package appwrite

import (
	"fmt"
	"os"

	aw "github.com/appwrite/sdk-for-go/v7/appwrite"
	"github.com/appwrite/sdk-for-go/v7/client"
)

// VerifiedIdentity is the clean domain model returned by the Appwrite wrapper.
type VerifiedIdentity struct {
	UserID    string
	Email     string
	Name      string
	Labels    []string
	TeamRoles map[string][]string // teamID -> confirmed roles (e.g. ["owner"])
}

// newJWTClient creates a stateless, per-request Appwrite client bound ONLY to the caller's JWT.
// Never attaches APPWRITE_API_KEY.
func newJWTClient(jwt string) client.Client {
	endpoint := os.Getenv("APPWRITE_ENDPOINT")
	if endpoint == "" {
		endpoint = "https://cloud.appwrite.io/v1"
	}
	return aw.NewClient(
		aw.WithEndpoint(endpoint),
		aw.WithProject(os.Getenv("APPWRITE_PROJECT_ID")),
		aw.WithJWT(jwt),
	)
}

// VerifyJWTAndMemberships validates the JWT with Appwrite and loads confirmed team roles.
func VerifyJWTAndMemberships(jwt string) (*VerifiedIdentity, error) {
	if jwt == "" {
		return nil, fmt.Errorf("auth: empty jwt")
	}

	// 1. Authoritatively verify the JWT against Appwrite Account API
	jwtClient := newJWTClient(jwt)
	acc := aw.NewAccount(jwtClient)

	user, err := acc.Get()
	if err != nil {
		return nil, fmt.Errorf("auth: jwt verification failed: %w", err)
	}
	if !user.Status {
		return nil, fmt.Errorf("auth: user account %s is disabled", user.Id)
	}

	// 2. Load confirmed team memberships via the singleton admin Users service
	usersSvc := aw.NewUsers(GetClient())
	memberships, err := usersSvc.ListMemberships(user.Id)
	if err != nil {
		return nil, fmt.Errorf("auth: failed to load team memberships for %s: %w", user.Id, err)
	}

	teamRoles := make(map[string][]string, len(memberships.Memberships))
	for _, m := range memberships.Memberships {
		if !m.Confirm {
			continue // Ignore unaccepted team invites
		}
		roles := make([]string, len(m.Roles))
		copy(roles, m.Roles)
		teamRoles[m.TeamId] = roles
	}

	labels := make([]string, len(user.Labels))
	copy(labels, user.Labels)

	return &VerifiedIdentity{
		UserID:    user.Id,
		Email:     user.Email,
		Name:      user.Name,
		Labels:    labels,
		TeamRoles: teamRoles,
	}, nil
}
