export interface MessageReplyDTO {
    id: number;
    senderId: number;
    content: string;
    isDeleted: boolean;
}

export interface MessageDTO {
    id: number;
    topicId: number;
    senderId: number;
    content: string;
    isDeleted: boolean;
    createdAt: string;
    replyTo: MessageReplyDTO | null;
}

export interface TopicDTO {
    id: number;
    serviceName: string;
    title: string;
    participantIds: number[]
}

export interface ClientToServerEvents {
    send_message: (payload: {topicId: number; content: string; replyToMessageId?: number}) => void;
    join_topic: (payload: {topicId: number}) =>  void;
    delete_message: (payload : {topicId: number; messageId: number}) => void;
}

export interface ServerToClientEvents {
    new_message: (message: MessageDTO) => void;
    room_joined: (payload: {topicId: number; history: MessageDTO[]}) =>  void;
    message_deleted: (payload : {topicId: number; messageId: number}) => void;
    error_event: (payload: {code: string; message: string}) => void;
}

export interface CreateTopicInput {
    serviceName: string;
    title: string;
    participantIds: number[]
}
export interface CreateMessageInput {
    topicId: number;
    senderId:number;
    content: string;
    replyToMessageId?: number;
}

export interface FindMessageQuery{
    topicId: number;
    limit?: number;
    beforeId?: bigint | number | undefined;
}