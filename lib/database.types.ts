
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "campaigns": {
                  Row: {
                    "body": string,"created_at": string,"daily_limit": number | null,"end_time": string,"id": string,"mailbox_id": string,"name": string,"one_per_company": boolean,"personal_line": boolean,"sending_days": (number)[],"skip_shared_inboxes": boolean,"start_date": string,"start_time": string,"started_at": string | null,"status": string,"subject": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string,"created_at"?: string,"daily_limit"?: number | null,"end_time"?: string,"id"?: string,"mailbox_id": string,"name": string,"one_per_company"?: boolean,"personal_line"?: boolean,"sending_days"?: (number)[],"skip_shared_inboxes"?: boolean,"start_date": string,"start_time"?: string,"started_at"?: string | null,"status"?: string,"subject"?: string,"user_id"?: string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"daily_limit"?: number | null,"end_time"?: string,"id"?: string,"mailbox_id"?: string,"name"?: string,"one_per_company"?: boolean,"personal_line"?: boolean,"sending_days"?: (number)[],"skip_shared_inboxes"?: boolean,"start_date"?: string,"start_time"?: string,"started_at"?: string | null,"status"?: string,"subject"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaigns_mailbox_id_user_id_fkey"
      columns: ["mailbox_id","user_id"]
isOneToOne: false
      referencedRelation: "mailboxes"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"leads": {
                  Row: {
                    "campaign_id": string,"claim_id": string | null,"claimed_at": string | null,"created_at": string,"email": string,"error": string | null,"fields": NonNullable<Json>,"id": string,"mailbox_id": string,"message_id": string | null,"position": number,"sent_at": string | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"claim_id"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"email": string,"error"?: string | null,"fields"?: NonNullable<Json>,"id"?: string,"mailbox_id": string,"message_id"?: string | null,"position"?: never,"sent_at"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"claim_id"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"email"?: string,"error"?: string | null,"fields"?: NonNullable<Json>,"id"?: string,"mailbox_id"?: string,"message_id"?: string | null,"position"?: never,"sent_at"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "leads_campaign_id_user_id_fkey"
      columns: ["campaign_id","user_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id","user_id"]
    },{
      foreignKeyName: "leads_mailbox_id_user_id_fkey"
      columns: ["mailbox_id","user_id"]
isOneToOne: false
      referencedRelation: "mailboxes"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"mailbox_secrets": {
                  Row: {
                    "encrypted_password": string,"mailbox_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "encrypted_password": string,"mailbox_id": string,"updated_at"?: string
                  }
                  Update: {
                    "encrypted_password"?: string,"mailbox_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mailbox_secrets_mailbox_id_fkey"
      columns: ["mailbox_id"]
isOneToOne: true
      referencedRelation: "mailboxes"
      referencedColumns: ["id"]
    }
                  ]
                },"mailboxes": {
                  Row: {
                    "consecutive_failures": number,"created_at": string,"daily_cap": number,"email": string,"from_name": string,"id": string,"last_error": string | null,"next_send_at": string | null,"paused": boolean,"postal_address": string,"timezone": string,"unsubscribe_text": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "consecutive_failures"?: number,"created_at"?: string,"daily_cap"?: number,"email": string,"from_name": string,"id"?: string,"last_error"?: string | null,"next_send_at"?: string | null,"paused"?: boolean,"postal_address": string,"timezone": string,"unsubscribe_text"?: string,"user_id"?: string
                  }
                  Update: {
                    "consecutive_failures"?: number,"created_at"?: string,"daily_cap"?: number,"email"?: string,"from_name"?: string,"id"?: string,"last_error"?: string | null,"next_send_at"?: string | null,"paused"?: boolean,"postal_address"?: string,"timezone"?: string,"unsubscribe_text"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"send_history": {
                  Row: {
                    "attempted_at": string,"campaign_id": string | null,"claim_id": string,"email": string,"mailbox_id": string,"outcome": string,"unsubscribe_token": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempted_at": string,"campaign_id"?: string | null,"claim_id": string,"email": string,"mailbox_id": string,"outcome"?: string,"unsubscribe_token"?: string,"user_id": string
                  }
                  Update: {
                    "attempted_at"?: string,"campaign_id"?: string | null,"claim_id"?: string,"email"?: string,"mailbox_id"?: string,"outcome"?: string,"unsubscribe_token"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "send_history_mailbox_id_user_id_fkey"
      columns: ["mailbox_id","user_id"]
isOneToOne: false
      referencedRelation: "mailboxes"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"suppressions": {
                  Row: {
                    "created_at": string,"email": string,"reason": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"reason"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"reason"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "check_addresses":
{ Args: { "p_campaign"?: string,"p_emails": (string)[] }; Returns: {
              "email": string,"reason": string
            }[]
                           },
"claim_due_leads":
{ Args: { "p_limit"?: number,"p_now"?: string }; Returns: {
              "body": string,"campaign_id": string,"claim_id": string,"fields": Json,"from_name": string,"lead_email": string,"lead_id": string,"mailbox_email": string,"mailbox_id": string,"postal_address": string,"subject": string,"unsubscribe_token": string,"user_id": string
            }[]
                           },
"record_send_result":
{ Args: { "p_claim_id": string,"p_error"?: string,"p_message_id"?: string,"p_now"?: string,"p_outcome": string }; Returns: boolean
                           },
"save_draft":
{ Args: { "p_campaign": Json,"p_id"?: string,"p_leads": Json }; Returns: string
                           },
"start_campaign":
{ Args: { "p_campaign": string,"p_expected": number }; Returns: undefined
                           },
"unsubscribe":
{ Args: { "p_token": string }; Returns: boolean
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
