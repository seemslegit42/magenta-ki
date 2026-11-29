package appwrite

import (
	"os"
	"sync"

	aw "github.com/appwrite/sdk-for-go/v7/appwrite"
	"github.com/appwrite/sdk-for-go/v7/client"
	"github.com/appwrite/sdk-for-go/v7/messaging"
	"github.com/appwrite/sdk-for-go/v7/storage"
	"github.com/appwrite/sdk-for-go/v7/tablesdb"
	"github.com/appwrite/sdk-for-go/v7/teams"
	"github.com/appwrite/sdk-for-go/v7/users"
)

var (
	sdkClient  client.Client
	once       sync.Once
	DatabaseID string
	BucketID   string
)

func GetClient() client.Client {
	once.Do(func() {
		endpoint := os.Getenv("APPWRITE_ENDPOINT")
		if endpoint == "" {
			endpoint = "https://cloud.appwrite.io/v1"
		}
		sdkClient = aw.NewClient(
			aw.WithEndpoint(endpoint),
			aw.WithProject(os.Getenv("APPWRITE_PROJECT_ID")),
			aw.WithKey(os.Getenv("APPWRITE_API_KEY")),
		)

		DatabaseID = os.Getenv("APPWRITE_DATABASE_ID")
		BucketID = os.Getenv("APPWRITE_BUCKET_ID")
	})
	return sdkClient
}

func GetTablesDB() *tablesdb.TablesDB {
	return aw.NewTablesDB(GetClient())
}

func GetStorage() *storage.Storage {
	return aw.NewStorage(GetClient())
}

func GetMessaging() *messaging.Messaging {
	return aw.NewMessaging(GetClient())
}

func GetUsers() *users.Users {
	return aw.NewUsers(GetClient())
}

func GetTeams() *teams.Teams {
	return aw.NewTeams(GetClient())
}
